'use strict';

const fs = require('fs');
const path = require('path');

const BASELINE_FILENAME = '.claude-lint-baseline.json';

/**
 * Saves the current scorecard as a baseline for future comparison.
 */
function saveBaseline(repoPath, scorecard) {
  const baselinePath = path.join(repoPath, BASELINE_FILENAME);
  const baseline = {
    timestamp: new Date().toISOString(),
    grade: scorecard.grade,
    score: scorecard.score,
    rules: {},
  };

  for (const result of scorecard.results) {
    baseline.rules[result.name] = {
      score: result.score,
      maxPoints: result.maxPoints,
      status: result.status,
    };
  }

  fs.writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + '\n', 'utf8');
  return baselinePath;
}

/**
 * Loads a previously saved baseline.
 */
function loadBaseline(repoPath) {
  const baselinePath = path.join(repoPath, BASELINE_FILENAME);
  if (!fs.existsSync(baselinePath)) {
    return null;
  }

  try {
    return JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  } catch (err) {
    return null;
  }
}

/**
 * Compares a scorecard against a baseline and returns a diff report.
 */
function compareBaseline(scorecard, baseline) {
  const diff = {
    scoreDelta: scorecard.score - baseline.score,
    gradeBefore: baseline.grade,
    gradeAfter: scorecard.grade,
    improved: [],
    regressed: [],
    unchanged: [],
    added: [],
    removed: [],
  };

  const baselineRules = baseline.rules || {};
  const currentRules = {};
  for (const result of scorecard.results) {
    currentRules[result.name] = result;
  }

  // Check current rules against baseline
  for (const result of scorecard.results) {
    const base = baselineRules[result.name];
    if (!base) {
      diff.added.push({ name: result.name, score: result.score, maxPoints: result.maxPoints });
      continue;
    }

    const delta = result.score - base.score;
    const entry = {
      name: result.name,
      before: base.score,
      after: result.score,
      maxPoints: result.maxPoints,
      delta,
    };

    if (delta > 0) diff.improved.push(entry);
    else if (delta < 0) diff.regressed.push(entry);
    else diff.unchanged.push(entry);
  }

  // Check for removed rules
  for (const name of Object.keys(baselineRules)) {
    if (!currentRules[name]) {
      diff.removed.push({ name, score: baselineRules[name].score });
    }
  }

  return diff;
}

/**
 * Formats a baseline comparison for terminal output.
 */
function formatBaselineDiff(diff) {
  const lines = [];
  const arrow = diff.scoreDelta >= 0 ? '↑' : '↓';
  const sign = diff.scoreDelta >= 0 ? '+' : '';
  const color = diff.scoreDelta >= 0 ? '\x1b[32m' : '\x1b[31m';
  const reset = '\x1b[0m';
  const dim = '\x1b[2m';
  const bold = '\x1b[1m';

  lines.push('');
  lines.push(`${bold}  Baseline Comparison${reset}`);
  lines.push(`  ${'─'.repeat(52)}`);
  lines.push(`  Score: ${diff.gradeBefore} → ${diff.gradeAfter}  ${color}(${sign}${diff.scoreDelta} ${arrow})${reset}`);
  lines.push('');

  if (diff.improved.length > 0) {
    for (const r of diff.improved) {
      lines.push(`  \x1b[32m↑${reset} ${r.name}: ${r.before} → ${r.after} ${dim}(+${r.delta})${reset}`);
    }
  }
  if (diff.regressed.length > 0) {
    for (const r of diff.regressed) {
      lines.push(`  \x1b[31m↓${reset} ${r.name}: ${r.before} → ${r.after} ${dim}(${r.delta})${reset}`);
    }
  }
  if (diff.added.length > 0) {
    for (const r of diff.added) {
      lines.push(`  \x1b[36m+${reset} ${r.name}: ${dim}new rule${reset} (${r.score}/${r.maxPoints})`);
    }
  }

  if (diff.improved.length === 0 && diff.regressed.length === 0) {
    lines.push(`  ${dim}No changes from baseline${reset}`);
  }

  lines.push('');
  return lines.join('\n');
}

module.exports = { saveBaseline, loadBaseline, compareBaseline, formatBaselineDiff, BASELINE_FILENAME };
