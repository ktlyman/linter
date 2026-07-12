'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  BEGIN_MARKER,
  installGitHook,
  uninstallGitHook,
  getGitHookStatus,
  generateManagedBlock,
  findGitDir,
} = require('../lib/git-hooks');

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
  });
});
