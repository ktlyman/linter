'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  BEGIN_MARKER,
  END_MARKER,
  installGitHook,
  uninstallGitHook,
  getGitHookStatus,
  generateManagedBlock,
  findGitDir,
  resolveHookEnvironment,
} = require('../lib/git-hooks');

// Keep git config lookups deterministic: a developer's global/system
// core.hooksPath must not leak into these fixtures.
process.env.GIT_CONFIG_GLOBAL = os.devNull;
process.env.GIT_CONFIG_SYSTEM = os.devNull;

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
}

function makeRealGitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lint-real-git-'));
  git(dir, 'init', '-q');
  return dir;
}

function makeGitRepo(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lint-git-hooks-'));
  fs.mkdirSync(path.join(dir, '.git', 'hooks'), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(dir, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
  }
  return dir;
}

describe('generateManagedBlock', () => {
  it('includes the threshold and managed marker', () => {
    const block = generateManagedBlock({ failUnder: 92 });
    assert.ok(block.includes(BEGIN_MARKER));
    assert.ok(block.includes('--fail-under 92'));
    assert.ok(block.includes('--preset core'));
    assert.ok(block.includes('AGENT_LINT_SKIP'));
  });

  it('passes --skip-if-absent so repos without an agent file are not blocked', () => {
    const block = generateManagedBlock({ failUnder: 90 });
    assert.ok(block.includes('--skip-if-absent'));
  });

  it('falls back to the default threshold for invalid values', () => {
    const block = generateManagedBlock({ failUnder: 999 });
    assert.ok(block.includes('--fail-under 80'));
  });

  it('supports explicit hook presets', () => {
    const block = generateManagedBlock({ preset: 'strict' });
    assert.ok(block.includes('--preset strict'));
  });
});

describe('findGitDir', () => {
  it('finds a normal .git directory', () => {
    const dir = makeGitRepo();
    assert.equal(findGitDir(dir), path.join(dir, '.git'));
  });

  it('finds a gitdir file used by worktrees', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lint-worktree-'));
    const actualGitDir = path.join(dir, '..', 'real-git-dir');
    fs.mkdirSync(actualGitDir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.git'), `gitdir: ${actualGitDir}\n`, 'utf8');
    assert.equal(findGitDir(dir), path.resolve(actualGitDir));
  });
});

describe('installGitHook', () => {
  it('creates a pre-commit hook when none exists', () => {
    const dir = makeGitRepo();
    const result = installGitHook(dir, { failUnder: 90 });
    const hookPath = path.join(dir, '.git', 'hooks', 'pre-commit');
    const content = fs.readFileSync(hookPath, 'utf8');

    assert.equal(result.installed, true);
    assert.equal(result.action, 'created');
    assert.equal(result.preset, 'core');
    assert.ok(content.startsWith('#!/bin/sh'));
    assert.ok(content.includes('--fail-under 90'));
    assert.ok(content.includes('--preset core'));
    assert.equal(fs.statSync(hookPath).mode & 0o111, 0o111);
  });

  it('installs with an explicit preset', () => {
    const dir = makeGitRepo();
    const result = installGitHook(dir, { preset: 'objective' });
    const content = fs.readFileSync(path.join(dir, '.git', 'hooks', 'pre-commit'), 'utf8');

    assert.equal(result.preset, 'objective');
    assert.ok(content.includes('--preset objective'));
  });

  it('appends to an unmanaged existing pre-commit hook', () => {
    const dir = makeGitRepo({
      '.git/hooks/pre-commit': '#!/bin/sh\necho existing\n',
    });
    const result = installGitHook(dir, { failUnder: 85 });
    const content = fs.readFileSync(path.join(dir, '.git', 'hooks', 'pre-commit'), 'utf8');

    assert.equal(result.action, 'appended');
    assert.ok(content.includes('echo existing'));
    assert.ok(content.includes(BEGIN_MARKER));
    assert.ok(content.includes('--fail-under 85'));
  });

  it('updates a previously managed hook block', () => {
    const dir = makeGitRepo();
    installGitHook(dir, { failUnder: 80 });
    const result = installGitHook(dir, { failUnder: 95 });
    const content = fs.readFileSync(path.join(dir, '.git', 'hooks', 'pre-commit'), 'utf8');

    assert.equal(result.action, 'updated');
    assert.ok(content.includes('--fail-under 95'));
    assert.equal((content.match(new RegExp(BEGIN_MARKER, 'g')) || []).length, 1);
  });

  it('reports an error outside a git repo', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lint-no-git-'));
    const result = installGitHook(dir);
    assert.equal(result.installed, false);
    assert.equal(result.action, 'error');
  });

  it('installs into the common hooks dir for a linked worktree', () => {
    // realpath: git reports resolved paths (/var is a symlink on macOS)
    const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lint-worktree-install-')));
    const main = path.join(parent, 'main');
    fs.mkdirSync(main);
    git(main, 'init', '-q');
    fs.writeFileSync(path.join(main, 'file.txt'), 'hello\n', 'utf8');
    git(main, 'add', 'file.txt');
    git(main, '-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '-q', '-m', 'init');
    const worktree = path.join(parent, 'wt');
    git(main, 'worktree', 'add', '-q', worktree);

    const result = installGitHook(worktree, { failUnder: 90 });

    // Ground truth: git resolves hooks from the COMMON dir, not the
    // per-worktree gitdir under .git/worktrees/<name>.
    const gitHooksDir = path.resolve(worktree, git(worktree, 'rev-parse', '--git-path', 'hooks'));
    assert.equal(result.installed, true);
    assert.equal(result.hookPath, path.join(gitHooksDir, 'pre-commit'));
    assert.equal(result.hookPath, path.join(main, '.git', 'hooks', 'pre-commit'));
    assert.ok(fs.existsSync(result.hookPath));
    assert.equal(
      fs.existsSync(path.join(main, '.git', 'worktrees', 'wt', 'hooks', 'pre-commit')),
      false
    );

    const status = getGitHookStatus(worktree);
    assert.equal(status.installed, true);
    assert.equal(status.managed, true);
    assert.equal(status.hookPath, result.hookPath);

    const removal = uninstallGitHook(worktree);
    assert.equal(removal.removed, true);
    assert.equal(fs.existsSync(result.hookPath), false);
  });

  it('refuses to install when core.hooksPath redirects hooks elsewhere', () => {
    const dir = makeRealGitRepo();
    git(dir, 'config', 'core.hooksPath', '.husky');

    const result = installGitHook(dir);
    assert.equal(result.installed, false);
    assert.equal(result.action, 'error');
    assert.match(result.message, /core\.hooksPath/);
    assert.match(result.message, /\.husky/);
    assert.equal(fs.existsSync(path.join(dir, '.git', 'hooks', 'pre-commit')), false);
  });

  it('preserves user content before and after the managed block across updates', () => {
    const dir = makeGitRepo();
    installGitHook(dir, { failUnder: 80 });
    const hookPath = path.join(dir, '.git', 'hooks', 'pre-commit');

    // Simulate user edits around the managed block.
    const installed = fs.readFileSync(hookPath, 'utf8');
    const edited = installed.replace('#!/bin/sh\n', '#!/bin/sh\necho before-step\n') + 'echo user-custom-step\n';
    fs.writeFileSync(hookPath, edited, 'utf8');

    const result = installGitHook(dir, { failUnder: 95 });
    const updated = fs.readFileSync(hookPath, 'utf8');

    assert.equal(result.action, 'updated');
    // Surrounding user content survives byte-for-byte: only the block changed.
    const expected = edited.replace(
      generateManagedBlock({ failUnder: 80 }),
      generateManagedBlock({ failUnder: 95 })
    );
    assert.equal(updated, expected);
    assert.ok(updated.startsWith('#!/bin/sh\necho before-step\n'));
    assert.ok(updated.endsWith(`${END_MARKER}\necho user-custom-step\n`));
    // Regression: the line after the block must not merge into the END comment.
    assert.ok(!updated.includes(`${END_MARKER}echo`));

    const removal = uninstallGitHook(dir);
    const remaining = fs.readFileSync(hookPath, 'utf8');
    assert.equal(removal.action, 'removed-block');
    assert.ok(remaining.includes('echo before-step'));
    assert.ok(remaining.includes('echo user-custom-step'));
    assert.ok(!remaining.includes(BEGIN_MARKER));
  });

  it('keeps following user content intact across repeated updates', () => {
    const dir = makeGitRepo();
    installGitHook(dir, { failUnder: 80 });
    const hookPath = path.join(dir, '.git', 'hooks', 'pre-commit');
    fs.appendFileSync(hookPath, 'echo user-custom-step\n', 'utf8');

    installGitHook(dir, { failUnder: 85 });
    installGitHook(dir, { failUnder: 90 });
    const content = fs.readFileSync(hookPath, 'utf8');

    assert.ok(content.endsWith(`${END_MARKER}\necho user-custom-step\n`));
    assert.equal((content.match(/echo user-custom-step/g) || []).length, 1);
  });
});

describe('uninstallGitHook', () => {
  it('removes the managed hook file when it owns the whole file', () => {
    const dir = makeGitRepo();
    installGitHook(dir);
    const hookPath = path.join(dir, '.git', 'hooks', 'pre-commit');
    const result = uninstallGitHook(dir);

    assert.equal(result.removed, true);
    assert.equal(result.action, 'deleted');
    assert.equal(fs.existsSync(hookPath), false);
  });

  it('removes only the managed block from mixed hooks', () => {
    const dir = makeGitRepo({
      '.git/hooks/pre-commit': '#!/bin/sh\necho existing\n',
    });
    installGitHook(dir);
    const result = uninstallGitHook(dir);
    const content = fs.readFileSync(path.join(dir, '.git', 'hooks', 'pre-commit'), 'utf8');

    assert.equal(result.removed, true);
    assert.equal(result.action, 'removed-block');
    assert.ok(content.includes('echo existing'));
    assert.ok(!content.includes(BEGIN_MARKER));
  });
});

describe('getGitHookStatus', () => {
  it('reports managed hook status', () => {
    const dir = makeGitRepo();
    installGitHook(dir);
    const status = getGitHookStatus(dir);
    assert.equal(status.isGitRepo, true);
    assert.equal(status.installed, true);
    assert.equal(status.managed, true);
    assert.equal(status.hooksPathOverride, null);
  });

  it('reports a core.hooksPath override honestly', () => {
    const dir = makeRealGitRepo();
    git(dir, 'config', 'core.hooksPath', '.husky');

    const status = getGitHookStatus(dir);
    assert.equal(status.isGitRepo, true);
    assert.equal(status.installed, false);
    assert.equal(status.hooksPathOverride, '.husky');
    assert.equal(status.hookPath, path.join(dir, '.husky', 'pre-commit'));
    assert.match(status.message, /core\.hooksPath/);
  });
});

describe('resolveHookEnvironment', () => {
  it('resolves the commondir file to the shared hooks dir', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lint-commondir-'));
    const main = path.join(parent, 'main');
    const worktree = path.join(parent, 'wt');
    const worktreeGitDir = path.join(main, '.git', 'worktrees', 'wt');
    fs.mkdirSync(path.join(main, '.git', 'hooks'), { recursive: true });
    fs.mkdirSync(worktreeGitDir, { recursive: true });
    fs.mkdirSync(worktree, { recursive: true });
    fs.writeFileSync(path.join(worktreeGitDir, 'commondir'), '../..\n', 'utf8');
    fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${worktreeGitDir}\n`, 'utf8');

    const hookEnv = resolveHookEnvironment(worktree);
    assert.equal(hookEnv.gitDir, worktreeGitDir);
    assert.equal(hookEnv.commonDir, path.join(main, '.git'));
    assert.equal(hookEnv.hooksDir, path.join(main, '.git', 'hooks'));
  });
});
