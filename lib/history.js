'use strict';

const fs = require('fs');
const path = require('path');

const HISTORY_FILENAME = '.claude-lint-history.json';
const MAX_ENTRIES = 50;

/**
 * Appends the current scorecard to the history file.
 * Keeps the last MAX_ENTRIES entries.
 */
function appendHistory(repoPath, scorecard) {
  const historyPath = path.join(repoPath, HISTORY_FILENAME);
  const history = loadHistory(repoPath);

  history.entries.push({
    timestamp: new Date().toISOString(),
    grade: scorecard.grade,
    score: scorecard.score,
    ruleCount: scorecard.results.length,
    passCount: scorecard.results.filter((r) => r.status === 'pass').length,
  });

  // Trim to MAX_ENTRIES
  if (history.entries.length > MAX_ENTRIES) {
    history.entries = history.entries.slice(-MAX_ENTRIES);
  }

  fs.writeFileSync(historyPath, JSON.stringify(history, null, 2) + '\n', 'utf8');
  return historyPath;
}

/**
 * Loads the history file, returning { entries: [...] }.
 */
function loadHistory(repoPath) {
  const historyPath = path.join(repoPath, HISTORY_FILENAME);
  if (!fs.existsSync(historyPath)) {
    return { entries: [] };
  }

  try {
    const data = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
    if (!Array.isArray(data.entries)) {
      return { entries: [] };
    }
    return data;
  } catch (err) {
    return { entries: [] };
  }
}

/**
 * Formats history as a terminal-friendly trend summary.
 */
function formatHistory(history) {
  const c = { reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', cyan: '\x1b[36m' };
  const lines = [];

  lines.push('');
  lines.push(`${c.bold}  Score History${c.reset}`);
  lines.push(`  ${'─'.repeat(52)}`);

  if (history.entries.length === 0) {
    lines.push(`  ${c.dim}No history recorded yet. Use --history-save to start tracking.${c.reset}`);
    lines.push('');
    return lines.join('\n');
  }

  // Sparkline
  const scores = history.entries.map((e) => e.score);
  const sparkline = buildSparkline(scores);
  lines.push(`  ${c.cyan}Trend:${c.reset} ${sparkline}`);
  lines.push('');

  // Summary stats
  const latest = scores[scores.length - 1];
  const first = scores[0];
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  const avg = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  const delta = latest - first;
  const arrow = delta > 0 ? `${c.green}↑` : delta < 0 ? `${c.red}↓` : `${c.dim}→`;
  const sign = delta > 0 ? '+' : '';

  lines.push(`  ${c.bold}Latest:${c.reset} ${latest}  ${arrow}${sign}${delta}${c.reset} since first recorded`);
  lines.push(`  ${c.dim}Min: ${min}  Max: ${max}  Avg: ${avg}  Entries: ${scores.length}${c.reset}`);
  lines.push('');

  // Last 5 entries
  const recent = history.entries.slice(-5);
  lines.push(`  ${c.bold}Recent:${c.reset}`);
  for (const entry of recent) {
    const date = entry.timestamp.split('T')[0];
    const gradeColor = entry.grade === 'A' || entry.grade === 'B' ? c.green : entry.grade === 'C' ? c.yellow : c.red;
    lines.push(`  ${c.dim}${date}${c.reset}  ${gradeColor}${entry.grade}${c.reset}  ${entry.score}/100  ${c.dim}(${entry.passCount}/${entry.ruleCount} rules pass)${c.reset}`);
  }

  lines.push('');
  return lines.join('\n');
}

/**
 * Builds a Unicode sparkline from an array of scores (0-100).
 */
function buildSparkline(scores) {
  const chars = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  const range = max - min || 1;

  return scores.map((s) => {
    const idx = Math.min(chars.length - 1, Math.floor(((s - min) / range) * (chars.length - 1)));
    return chars[idx];
  }).join('');
}

module.exports = { appendHistory, loadHistory, formatHistory, HISTORY_FILENAME };
