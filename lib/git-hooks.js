'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const BEGIN_MARKER = '# >>> claude-md-lint managed block >>>';
const END_MARKER = '# <<< claude-md-lint managed block <<<';
const DEFAULT_FAIL_UNDER = 80;
const DEFAULT_HOOK_PRESET = 'core';
const KNOWN_PRESETS = new Set(['core', 'recommended', 'strict', 'relaxed', 'objective']);

function installGitHook(repoPath, options = {}) {
  const hookEnv = resolveHookEnvironment(repoPath);
  if (!hookEnv) {
    return {
      installed: false,
      action: 'error',
      message: 'No .git directory found. Run this inside a local git repository.',
    };
  }

  if (hookEnv.hooksPathOverride) {
    return {
      installed: false,
      action: 'error',
      hooksPathOverride: hookEnv.hooksPathOverride,
      message: `git core.hooksPath is set to "${hookEnv.hooksPathOverride}", so git ignores ${path.join(hookEnv.commonDir, 'hooks')}. Add the hook to that directory yourself, or unset core.hooksPath and re-run.`,
    };
  }

  const hooksDir = hookEnv.hooksDir;
  const hookPath = path.join(hooksDir, 'pre-commit');
  const failUnder = normalizeFailUnder(options.failUnder);
  const preset = normalizePreset(options.preset);
  const block = generateManagedBlock({ failUnder, preset });

  fs.mkdirSync(hooksDir, { recursive: true });

  let action = 'created';
  let content;
  if (fs.existsSync(hookPath)) {
    const existing = fs.readFileSync(hookPath, 'utf8');
    if (hasManagedBlock(existing)) {
      content = replaceManagedBlock(existing, block);
      action = 'updated';
    } else {
      const separator = existing.endsWith('\n') ? '\n' : '\n\n';
      content = `${existing}${separator}${block}\n`;
      action = 'appended';
    }
  } else {
    content = `#!/bin/sh\n\n${block}\n`;
  }

  fs.writeFileSync(hookPath, content, 'utf8');
  fs.chmodSync(hookPath, 0o755);

  return {
    installed: true,
    action,
    hookPath,
    failUnder,
    preset,
    message: `Local pre-commit hook ${action} at ${path.relative(path.resolve(repoPath), hookPath)}`,
  };
}

function uninstallGitHook(repoPath) {
  const hookEnv = resolveHookEnvironment(repoPath);
  if (!hookEnv) {
    return {
      removed: false,
      action: 'error',
      message: 'No .git directory found. Run this inside a local git repository.',
    };
  }

  const hookPath = path.join(hookEnv.hooksDir, 'pre-commit');
  if (!fs.existsSync(hookPath)) {
    return {
      removed: false,
      action: 'missing',
      hookPath,
      message: 'No local pre-commit hook is installed.',
    };
  }

  const existing = fs.readFileSync(hookPath, 'utf8');
  if (!hasManagedBlock(existing)) {
    return {
      removed: false,
      action: 'unmanaged',
      hookPath,
      message: 'A pre-commit hook exists, but it is not managed by claude-md-lint.',
    };
  }

  const updated = removeManagedBlock(existing).trim();
  if (!updated || updated === '#!/bin/sh') {
    fs.unlinkSync(hookPath);
    return {
      removed: true,
      action: 'deleted',
      hookPath,
      message: 'Removed the managed local pre-commit hook.',
    };
  }

  fs.writeFileSync(hookPath, `${updated}\n`, 'utf8');
  fs.chmodSync(hookPath, 0o755);
  return {
    removed: true,
    action: 'removed-block',
    hookPath,
    message: 'Removed the managed block from the local pre-commit hook.',
  };
}

function getGitHookStatus(repoPath) {
  const hookEnv = resolveHookEnvironment(repoPath);
  if (!hookEnv) {
    return {
      isGitRepo: false,
      installed: false,
      managed: false,
      message: 'No .git directory found.',
    };
  }

  const overrideNote = hookEnv.hooksPathOverride
    ? ` (git core.hooksPath = "${hookEnv.hooksPathOverride}")`
    : '';
  const hookPath = path.join(hookEnv.hooksDir, 'pre-commit');
  if (!fs.existsSync(hookPath)) {
    return {
      isGitRepo: true,
      installed: false,
      managed: false,
      hookPath,
      hooksPathOverride: hookEnv.hooksPathOverride,
      message: `No local pre-commit hook is installed.${overrideNote}`,
    };
  }

  const content = fs.readFileSync(hookPath, 'utf8');
  const managed = hasManagedBlock(content);
  return {
    isGitRepo: true,
    installed: true,
    managed,
    hookPath,
    hooksPathOverride: hookEnv.hooksPathOverride,
    message: managed
      ? `Local pre-commit hook is installed and managed by claude-md-lint.${overrideNote}`
      : `A local pre-commit hook exists, but it is not managed by claude-md-lint.${overrideNote}`,
  };
}

function generateManagedBlock(options = {}) {
  const failUnder = normalizeFailUnder(options.failUnder);
  const preset = normalizePreset(options.preset);
  // --skip-if-absent: a commit hook gates the quality of an agent file that
  // exists; it must not block commits in repos that simply have none.
  const args = `. --preset ${preset} --fail-under ${failUnder} --skip-if-absent`;

  return [
    BEGIN_MARKER,
    '# Runs agent instruction lint before local commits.',
    '# Set AGENT_LINT_SKIP=1 to bypass this hook for one commit.',
    'agent_lint_status=0',
    'if [ "${AGENT_LINT_SKIP:-}" = "1" ] || [ "${CLAUDE_MD_LINT_SKIP:-}" = "1" ]; then',
    '  echo "agent-lint: skipped by environment variable"',
    'elif [ -x "./node_modules/.bin/agent-lint" ]; then',
    `  ./node_modules/.bin/agent-lint ${args}`,
    '  agent_lint_status=$?',
    'elif [ -x "./node_modules/.bin/claude-md-lint" ]; then',
    `  ./node_modules/.bin/claude-md-lint ${args}`,
    '  agent_lint_status=$?',
    'elif command -v agent-lint >/dev/null 2>&1; then',
    `  agent-lint ${args}`,
    '  agent_lint_status=$?',
    'elif command -v claude-md-lint >/dev/null 2>&1; then',
    `  claude-md-lint ${args}`,
    '  agent_lint_status=$?',
    'elif [ -f "./index.js" ] && [ -f "./package.json" ] && grep -q \'"claude-md-lint"\' "./package.json"; then',
    `  node ./index.js ${args}`,
    '  agent_lint_status=$?',
    'else',
    '  echo "agent-lint: command not found. Install claude-md-lint or run npm install." >&2',
    '  agent_lint_status=127',
    'fi',
    'if [ "$agent_lint_status" -ne 0 ]; then',
    '  exit "$agent_lint_status"',
    'fi',
    END_MARKER,
  ].join('\n');
}

function findGitDir(repoPath) {
  const root = path.resolve(repoPath);
  const dotGit = path.join(root, '.git');
  if (!fs.existsSync(dotGit)) return null;

  const stat = fs.statSync(dotGit);
  if (stat.isDirectory()) return dotGit;
  if (!stat.isFile()) return null;

  const content = fs.readFileSync(dotGit, 'utf8').trim();
  const match = content.match(/^gitdir:\s*(.+)$/i);
  if (!match) return null;

  const gitDir = match[1].trim();
  return path.isAbsolute(gitDir) ? gitDir : path.resolve(root, gitDir);
}

/**
 * Resolves where git actually reads hooks for this checkout: the common git
 * dir (linked worktrees share the main repo's hooks) plus any core.hooksPath
 * override, which redirects hooks away from <commonDir>/hooks entirely.
 */
function resolveHookEnvironment(repoPath) {
  const gitDir = findGitDir(repoPath);
  if (!gitDir) return null;

  const commonDir = findCommonGitDir(gitDir);
  const hooksPathOverride = findHooksPathOverride(repoPath, gitDir, commonDir);
  const hooksDir = hooksPathOverride
    ? path.resolve(path.resolve(repoPath), hooksPathOverride)
    : path.join(commonDir, 'hooks');

  return { gitDir, commonDir, hooksDir, hooksPathOverride };
}

/**
 * In a linked worktree the per-worktree git dir contains a `commondir` file
 * pointing at the main repository's .git dir, which is where hooks live.
 */
function findCommonGitDir(gitDir) {
  const commondirFile = path.join(gitDir, 'commondir');
  if (!fs.existsSync(commondirFile)) return gitDir;

  let target;
  try {
    target = fs.readFileSync(commondirFile, 'utf8').trim();
  } catch (err) {
    return gitDir;
  }
  if (!target) return gitDir;
  return path.isAbsolute(target) ? target : path.resolve(gitDir, target);
}

/**
 * Returns the effective core.hooksPath value, or null when unset. Prefers
 * asking git itself (covers local, worktree, global, and system config);
 * falls back to a conservative parse of the local config files when git
 * is unavailable.
 */
function findHooksPathOverride(repoPath, gitDir, commonDir) {
  const viaGit = readHooksPathViaGit(repoPath);
  if (viaGit !== undefined) return viaGit;

  const candidates = [path.join(gitDir, 'config.worktree'), path.join(commonDir, 'config')];
  for (const configPath of candidates) {
    const value = readHooksPathFromConfigFile(configPath);
    if (value) return value;
  }
  return null;
}

function readHooksPathViaGit(repoPath) {
  let result;
  try {
    result = spawnSync('git', ['-C', path.resolve(repoPath), 'config', '--get', 'core.hooksPath'], {
      encoding: 'utf8',
    });
  } catch (err) {
    return undefined;
  }
  if (result.error) return undefined;
  if (result.status === 0) return result.stdout.trim() || null;
  if (result.status === 1) return null; // git ran; the key is unset
  return undefined; // discovery failed; fall back to manual parsing
}

function readHooksPathFromConfigFile(configPath) {
  if (!fs.existsSync(configPath)) return null;

  let lines;
  try {
    lines = fs.readFileSync(configPath, 'utf8').split('\n');
  } catch (err) {
    return null;
  }

  let inCore = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('[')) {
      inCore = /^\[core\]/i.test(line);
      continue;
    }
    if (!inCore || line.startsWith('#') || line.startsWith(';')) continue;
    const match = line.match(/^hookspath\s*=\s*(.+)$/i);
    if (match) return match[1].trim();
  }
  return null;
}

function hasManagedBlock(content) {
  return content.includes(BEGIN_MARKER) && content.includes(END_MARKER);
}

function replaceManagedBlock(content, block) {
  // The replacement block has no trailing newline, so the match must not
  // consume the one that separates the END marker from user content below.
  return content.replace(managedBlockRegex(false), block);
}

function removeManagedBlock(content) {
  return content.replace(managedBlockRegex(true), '').replace(/\n{3,}/g, '\n\n');
}

function managedBlockRegex(consumeTrailingNewline) {
  const tail = consumeTrailingNewline ? '\\n?' : '';
  return new RegExp(`${escapeRegExp(BEGIN_MARKER)}[\\s\\S]*?${escapeRegExp(END_MARKER)}${tail}`);
}

function normalizeFailUnder(value) {
  if (value == null) return DEFAULT_FAIL_UNDER;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100) {
    return DEFAULT_FAIL_UNDER;
  }
  return parsed;
}

function normalizePreset(value) {
  if (typeof value !== 'string' || value.trim() === '') return DEFAULT_HOOK_PRESET;
  const normalized = value.trim();
  return KNOWN_PRESETS.has(normalized) ? normalized : DEFAULT_HOOK_PRESET;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
  BEGIN_MARKER,
  END_MARKER,
  DEFAULT_FAIL_UNDER,
  DEFAULT_HOOK_PRESET,
  installGitHook,
  uninstallGitHook,
  getGitHookStatus,
  generateManagedBlock,
  findGitDir,
  resolveHookEnvironment,
};
