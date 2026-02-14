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
 * Loads configuration from the repo root or returns defaults.
 * Config files can override rule settings, thresholds, and ignored rules.
 *
 * Example .claude-lint.json:
 * {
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

module.exports = { loadConfig, DEFAULT_CONFIG };
