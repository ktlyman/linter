'use strict';

const fs = require('fs');
const path = require('path');

const CONFIG_FILENAMES = [
  '.claude-lint.json',
  '.claude-lint.js',
  'claude-lint.config.json',
];

const DEFAULT_CONFIG = {
  rules: {},
  thresholds: {
    contextBudgetLines: 150,
    contextBudgetHardLimit: 200,
    ruleFileMaxLines: 80,
  },
  ignore: [],
};

/**
 * Built-in shareable config presets.
 */
const PRESETS = {
  core: {
    rules: {
      'common-tasks': { enabled: false },
      'context-budget': { enabled: false },
      'directory-structure': { enabled: false },
      'duplication-detection': { enabled: false },
      'error-handling-guidance': { enabled: false },
      'gotchas-and-constraints': { enabled: false },
      'instruction-signaling': { enabled: false },
      'one-instruction-per-bullet': { enabled: false },
      'positive-negative-examples': { enabled: false },
      'readability': { enabled: false },
      'section-ordering': { enabled: false },
      'security-invariants': { enabled: false },
      'staleness-signals': { enabled: false },
      'testing-guidance': { enabled: false },
      'tier-separation': { enabled: false },
    },
    thresholds: {
      contextBudgetLines: 250,
      contextBudgetHardLimit: 400,
      ruleFileMaxLines: 120,
    },
    ignore: [],
  },
  recommended: {
    rules: {},
    thresholds: {
      contextBudgetLines: 150,
      contextBudgetHardLimit: 200,
      ruleFileMaxLines: 80,
    },
    ignore: [],
  },
  strict: {
    rules: {
      'context-budget': { maxPoints: 15 },
      'validation-commands': { maxPoints: 20 },
      'security-invariants': { maxPoints: 15 },
    },
    thresholds: {
      contextBudgetLines: 120,
      contextBudgetHardLimit: 160,
      ruleFileMaxLines: 60,
    },
    ignore: [],
  },
  relaxed: {
    rules: {
      'staleness-signals': { enabled: false },
      'section-ordering': { enabled: false },
      'readability': { enabled: false },
    },
    thresholds: {
      contextBudgetLines: 250,
      contextBudgetHardLimit: 400,
      ruleFileMaxLines: 120,
    },
    ignore: [],
  },
  objective: {
    rules: {
      'common-tasks': { enabled: false },
      'context-budget': { enabled: false },
      'error-handling-guidance': { enabled: false },
      'gotchas-and-constraints': { enabled: false },
      'instruction-signaling': { enabled: false },
      'one-instruction-per-bullet': { enabled: false },
      'positive-negative-examples': { enabled: false },
      'readability': { enabled: false },
      'section-ordering': { enabled: false },
      'testing-guidance': { enabled: false },
      'tier-separation': { enabled: false },
    },
    thresholds: {
      contextBudgetLines: 250,
      contextBudgetHardLimit: 400,
      ruleFileMaxLines: 120,
    },
    ignore: [],
  },
};

/**
 * Loads configuration from the repo root or returns defaults.
 * Supports an `extends` field for shareable config presets.
 *
 * Example .claude-lint.json:
 * {
 *   "extends": "strict",
 *   "rules": {
 *     "staleness-signals": { "enabled": false },
 *     "context-budget": { "maxPoints": 15 }
 *   },
 *   "thresholds": {
 *     "contextBudgetLines": 200
 *   }
 * }
 */
function loadConfig(repoPath) {
  const config = deepClone(DEFAULT_CONFIG);

  for (const filename of CONFIG_FILENAMES) {
    const filePath = path.join(repoPath, filename);
    if (fs.existsSync(filePath)) {
      try {
        let userConfig;
        if (filename.endsWith('.js')) {
          userConfig = require(filePath);
        } else {
          const raw = fs.readFileSync(filePath, 'utf8');
          userConfig = JSON.parse(raw);
        }

        // Process extends before merging user overrides
        if (userConfig.extends) {
          const bases = Array.isArray(userConfig.extends) ? userConfig.extends : [userConfig.extends];
          for (const base of bases) {
            const resolved = resolveExtends(base, repoPath);
            if (resolved) {
              mergeConfig(config, resolved);
            } else {
              config._configError = `Unknown preset or unresolvable extends: "${base}"`;
            }
          }
        }

        mergeConfig(config, userConfig);
        config._configPath = filePath;
        break;
      } catch (err) {
        config._configError = `Failed to load ${filename}: ${err.message}`;
      }
    }
  }

  return config;
}

function applyPreset(config, name, repoPath) {
  const next = deepClone(config || DEFAULT_CONFIG);
  const resolved = resolveExtends(name, repoPath);
  if (!resolved) {
    next._configError = `Unknown preset or unresolvable preset: "${name}"`;
    return next;
  }

  mergeConfig(next, resolved);
  next._preset = name;
  return next;
}

/**
 * Resolves an `extends` value to a config object.
 * Supports built-in preset names, relative file paths, and absolute paths.
 */
function resolveExtends(name, repoPath) {
  // Check built-in presets
  if (PRESETS[name]) {
    return deepClone(PRESETS[name]);
  }

  // Check if it's a file path
  const resolved = path.isAbsolute(name) ? name : path.join(repoPath, name);
  if (fs.existsSync(resolved)) {
    try {
      if (resolved.endsWith('.js')) {
        return require(resolved);
      }
      return JSON.parse(fs.readFileSync(resolved, 'utf8'));
    } catch (err) {
      return null;
    }
  }

  return null;
}

function mergeConfig(target, source) {
  if (source.rules && typeof source.rules === 'object') {
    for (const [name, overrides] of Object.entries(source.rules)) {
      target.rules[name] = { ...(target.rules[name] || {}), ...overrides };
    }
  }
  if (source.thresholds && typeof source.thresholds === 'object') {
    Object.assign(target.thresholds, source.thresholds);
  }
  if (Array.isArray(source.ignore)) {
    target.ignore = source.ignore;
  }
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

module.exports = { loadConfig, DEFAULT_CONFIG, PRESETS, resolveExtends, applyPreset };
