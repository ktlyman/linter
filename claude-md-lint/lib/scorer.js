'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Loads all rule modules from the rules/ directory.
 */
function loadRules() {
  const rulesDir = path.join(__dirname, 'rules');
  const files = fs.readdirSync(rulesDir).filter((f) => f.endsWith('.js')).sort();
  return files.map((f) => require(path.join(rulesDir, f)));
}

/**
 * Runs all rules against the parsed context and returns a scorecard.
 */
function score(context) {
  const rules = loadRules();
  const results = [];
  let totalScore = 0;
  let totalMaxPoints = 0;

  for (const rule of rules) {
    const result = rule.check(context);
    totalMaxPoints += rule.maxPoints;

    const entry = {
      name: rule.name,
      description: rule.description,
      severity: rule.severity,
      maxPoints: rule.maxPoints,
      score: result.score,
      passed: result.passed,
      message: result.message,
      details: result.details || [],
      status: getStatus(result, rule),
    };

    totalScore += result.score;
    results.push(entry);
  }

  // Normalize to 100-point scale
  const normalizedScore = Math.round((totalScore / totalMaxPoints) * 100);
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

module.exports = { score, loadRules };
