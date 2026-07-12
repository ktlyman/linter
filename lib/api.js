'use strict';

// Programmatic entry point. `require('claude-md-lint')` must never execute
// the CLI (index.js runs main() on load); it exposes the pipeline instead.
const { parseRepo, AGENT_FORMATS } = require('./parser');
const { score, loadRules, validateRule } = require('./scorer');
const { loadConfig, applyPreset, PRESETS } = require('./config');
const {
  formatTerminal,
  formatJSON,
  formatSARIF,
  formatMarkdown,
} = require('./reporter');

/**
 * Lints a repository and returns the scorecard.
 *
 * @param {string} repoPath - repository to lint
 * @param {object} [options] - { preset, format, scope, recursive, depth, customRulesDir }
 */
function lint(repoPath, options = {}) {
  let config = loadConfig(repoPath);
  if (options.preset) {
    config = applyPreset(config, options.preset, repoPath);
  }
  // Machine scope is caller-supplied only; never taken from linted-repo config.
  const scope = options.scope === 'machine' ? 'machine' : 'repo';
  const context = parseRepo(repoPath, {
    recursive: Boolean(options.recursive),
    depth: options.depth || 1,
    format: options.format || 'auto',
    scope,
  });
  if (!context.claudeMd) {
    return { error: 'No supported agent instruction file found', context };
  }
  return score(context, { config, customRulesDir: options.customRulesDir || null });
}

module.exports = {
  lint,
  parseRepo,
  score,
  loadRules,
  validateRule,
  loadConfig,
  applyPreset,
  PRESETS,
  AGENT_FORMATS,
  formatTerminal,
  formatJSON,
  formatSARIF,
  formatMarkdown,
};
