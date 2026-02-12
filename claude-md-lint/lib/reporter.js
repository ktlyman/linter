'use strict';

// ANSI color codes
const c = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  bgRed: '\x1b[41m',
  bgGreen: '\x1b[42m',
  bgYellow: '\x1b[43m',
  bgBlue: '\x1b[44m',
};

const STATUS_ICONS = {
  pass: `${c.green}✓ PASS${c.reset}`,
  warn: `${c.yellow}⚠ WARN${c.reset}`,
  fail: `${c.red}✗ FAIL${c.reset}`,
};

const GRADE_COLORS = {
  A: c.green,
  B: c.green,
  C: c.yellow,
  D: c.red,
  F: c.red,
};

/**
 * Formats the scorecard for terminal output.
 */
function formatTerminal(scorecard, options = {}) {
  const { verbose = false } = options;
  const lines = [];

  // Header
  lines.push('');
  lines.push(`${c.bold}${c.cyan}╔══════════════════════════════════════════════════════╗${c.reset}`);
  lines.push(`${c.bold}${c.cyan}║          claude-md-lint — Scorecard                  ║${c.reset}`);
  lines.push(`${c.bold}${c.cyan}╚══════════════════════════════════════════════════════╝${c.reset}`);
  lines.push('');

  // Grade
  const gradeColor = GRADE_COLORS[scorecard.grade] || c.white;
  lines.push(
    `  ${c.bold}Grade:${c.reset}  ${gradeColor}${c.bold}${scorecard.grade}${c.reset}  ${c.dim}(${scorecard.score}/100)${c.reset}`
  );
  lines.push('');

  // Rule results
  lines.push(`${c.bold}  Rules${c.reset}`);
  lines.push(`  ${'─'.repeat(52)}`);

  for (const result of scorecard.results) {
    const icon = STATUS_ICONS[result.status];
    const points = `${c.dim}[${result.score}/${result.maxPoints}]${c.reset}`;
    lines.push(`  ${icon}  ${points}  ${result.name}`);
    lines.push(`         ${c.dim}${result.message}${c.reset}`);

    if (verbose && result.details.length > 0) {
      for (const detail of result.details) {
        lines.push(`         ${c.dim}  → ${detail}${c.reset}`);
      }
    }

    lines.push('');
  }

  // File breakdown
  if (scorecard.files.length > 0) {
    lines.push(`${c.bold}  Files${c.reset}`);
    lines.push(`  ${'─'.repeat(52)}`);

    for (const file of scorecard.files) {
      const typeLabel = file.type === 'root' ? 'CLAUDE.md' : file.type === 'readme' ? 'README' : 'rule';
      lines.push(
        `  ${c.blue}▸${c.reset} ${file.path}  ${c.dim}(${file.lineCount} lines, ${typeLabel})${c.reset}`
      );
    }

    lines.push('');
  }

  // Top 3 suggestions
  if (scorecard.suggestions.length > 0) {
    lines.push(`${c.bold}${c.magenta}  Top Suggestions${c.reset}`);
    lines.push(`  ${'─'.repeat(52)}`);

    for (let i = 0; i < scorecard.suggestions.length; i++) {
      const s = scorecard.suggestions[i];
      const impactLabel = `+${s.impact} pts`;
      lines.push(
        `  ${c.magenta}${i + 1}.${c.reset} ${c.bold}${s.rule}${c.reset} ${c.dim}(${impactLabel})${c.reset}`
      );
      lines.push(`     ${s.suggestion}`);
      lines.push('');
    }
  } else {
    lines.push(`  ${c.green}${c.bold}No suggestions — perfect score!${c.reset}`);
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Formats the scorecard as JSON.
 */
function formatJSON(scorecard) {
  return JSON.stringify(scorecard, null, 2);
}

module.exports = { formatTerminal, formatJSON };
