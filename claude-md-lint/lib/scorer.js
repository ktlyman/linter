'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Loads all built-in rule modules from the rules/ directory.
 */
function loadRules() {
  const rulesDir = path.join(__dirname, 'rules');
  const files = fs.readdirSync(rulesDir).filter((f) => f.endsWith('.js')).sort();
  return files.map((f) => require(path.join(rulesDir, f)));
}

/**
 * Loads custom rule modules from an external directory.
 */
function loadCustomRules(rulesDir) {
  if (!rulesDir || !fs.existsSync(rulesDir)) return [];
  const resolved = path.resolve(rulesDir);
  const files = fs.readdirSync(resolved).filter((f) => f.endsWith('.js')).sort();
  return files.map((f) => {
    const rule = require(path.join(resolved, f));
    rule._custom = true;
    return rule;
  });
}

/**
 * Runs all rules against the parsed context and returns a scorecard.
 * Supports config overrides for disabling rules and adjusting weights.
 */
function score(context, options = {}) {
  const { config = {}, customRulesDir = null } = options;
  const ruleConfig = config.rules || {};
  const ignoredRules = config.ignore || [];

  let rules = loadRules();

  // Load custom rules if a directory was specified
  if (customRulesDir) {
    rules = rules.concat(loadCustomRules(customRulesDir));
  }

  const results = [];
  let totalScore = 0;
  let totalMaxPoints = 0;

  for (const rule of rules) {
    // Skip disabled or ignored rules
    const rc = ruleConfig[rule.name] || {};
    if (rc.enabled === false || ignoredRules.includes(rule.name)) continue;

    // Allow config to override maxPoints
    const maxPoints = rc.maxPoints != null ? rc.maxPoints : rule.maxPoints;

    const result = rule.check(context);
    totalMaxPoints += maxPoints;

    // Re-scale score if maxPoints was overridden
    const scaledScore =
      rc.maxPoints != null && rule.maxPoints > 0
        ? Math.round((result.score / rule.maxPoints) * maxPoints)
        : result.score;

    const entry = {
      name: rule.name,
      description: rule.description,
      severity: rule.severity,
      maxPoints,
      score: Math.min(scaledScore, maxPoints),
      passed: result.passed,
      message: result.message,
      details: result.details || [],
      status: getStatus(result, { maxPoints }),
      custom: rule._custom || false,
    };

    totalScore += entry.score;
    results.push(entry);
  }

  // Normalize to 100-point scale
  const normalizedScore = totalMaxPoints > 0 ? Math.round((totalScore / totalMaxPoints) * 100) : 0;
  const grade = calculateGrade(normalizedScore);

  return {
    grade,
    score: normalizedScore,
    totalPoints: totalScore,
    maxPoints: totalMaxPoints,
    results,
    suggestions: generateSuggestions(results),
    files: buildFileBreakdown(context),
  };
}

function getStatus(result, rule) {
  if (result.passed && result.score === rule.maxPoints) return 'pass';
  if (result.passed) return 'warn';
  return 'fail';
}

function calculateGrade(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

/**
 * Generates the top 3 highest-impact improvement suggestions.
 */
function generateSuggestions(results) {
  const improvable = results
    .filter((r) => r.score < r.maxPoints)
    .map((r) => ({
      rule: r.name,
      impact: r.maxPoints - r.score,
      severity: r.severity,
      suggestion: getSuggestion(r),
    }))
    .sort((a, b) => {
      // Sort by impact descending, then by severity weight
      const severityWeight = { error: 3, warning: 2, info: 1 };
      const weightDiff = (severityWeight[b.severity] || 0) - (severityWeight[a.severity] || 0);
      return b.impact - a.impact || weightDiff;
    });

  return improvable.slice(0, 3);
}

function getSuggestion(result) {
  const suggestions = {
    'context-budget':
      'Trim CLAUDE.md to under 150 lines. Move detailed guides to .claude/rules/ or README.md.',
    'validation-commands':
      'Add explicit build/test/lint commands (e.g., `npm test`, `make lint`) to CLAUDE.md.',
    'tier-separation':
      'Move README-style content (project description, quickstart) to README.md and runbooks to skills.',
    'instruction-signaling':
      'Add MUST/SHOULD/MAY to instruction bullets to clarify whether they are mandatory or advisory.',
    'duplication-detection':
      'Remove content duplicated between CLAUDE.md and README.md. Keep agent instructions in CLAUDE.md only.',
    'one-instruction-per-bullet':
      'Split multi-instruction bullets into separate bullets, one instruction each.',
    'positive-negative-examples':
      'For each "DO NOT" rule, add guidance on what to do instead (e.g., "Instead, use...").',
    'directory-structure':
      'Rename vague rule files (rule1.md, misc.md) to descriptive names reflecting their purpose.',
    'staleness-signals':
      'Resolve or remove TODO/FIXME/placeholder text from CLAUDE.md and rule files.',
    'security-invariants':
      'Add a security section covering secrets handling, .env files, and credential management.',
  };

  return suggestions[result.name] || result.message;
}

/**
 * Builds per-file breakdown information.
 */
function buildFileBreakdown(context) {
  const files = [];

  if (context.claudeMd) {
    files.push({
      path: context.claudeMd.relativePath,
      lineCount: context.claudeMd.lineCount,
      type: 'root',
    });
  }

  if (context.readmeMd) {
    files.push({
      path: context.readmeMd.relativePath,
      lineCount: context.readmeMd.lineCount,
      type: 'readme',
    });
  }

  for (const rf of context.ruleFiles) {
    files.push({
      path: rf.relativePath,
      lineCount: rf.lineCount,
      type: 'rule',
      hasFrontmatter: rf.frontmatter !== null,
    });
  }

  return files;
}

module.exports = { score, loadRules, loadCustomRules };
