'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { appendHistory, loadHistory, formatHistory, HISTORY_FILENAME } = require('../lib/history');

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lint-history-'));
}

function makeScorecard(score) {
  return {
    grade: score >= 90 ? 'A' : score >= 80 ? 'B' : 'C',
    score,
    results: [
      { name: 'rule-a', score: 8, maxPoints: 10, status: 'warn' },
      { name: 'rule-b', score: 10, maxPoints: 10, status: 'pass' },
    ],
  };
}

describe('appendHistory', () => {
  it('creates history file on first save', () => {
    const dir = makeTmpDir();
    appendHistory(dir, makeScorecard(85));
    const historyPath = path.join(dir, HISTORY_FILENAME);
    assert.ok(fs.existsSync(historyPath));
    const data = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
    assert.equal(data.entries.length, 1);
    assert.equal(data.entries[0].score, 85);
  });

  it('appends to existing history', () => {
    const dir = makeTmpDir();
    appendHistory(dir, makeScorecard(80));
    appendHistory(dir, makeScorecard(85));
    appendHistory(dir, makeScorecard(90));
    const data = JSON.parse(fs.readFileSync(path.join(dir, HISTORY_FILENAME), 'utf8'));
    assert.equal(data.entries.length, 3);
    assert.equal(data.entries[2].score, 90);
  });

  it('stores grade and pass count', () => {
    const dir = makeTmpDir();
    appendHistory(dir, makeScorecard(95));
    const data = JSON.parse(fs.readFileSync(path.join(dir, HISTORY_FILENAME), 'utf8'));
    assert.equal(data.entries[0].grade, 'A');
    assert.equal(data.entries[0].passCount, 1);
    assert.equal(data.entries[0].ruleCount, 2);
  });
});

describe('loadHistory', () => {
  it('returns empty entries when no file exists', () => {
    const dir = makeTmpDir();
    const history = loadHistory(dir);
    assert.deepEqual(history.entries, []);
  });

  it('loads previously saved history', () => {
    const dir = makeTmpDir();
    appendHistory(dir, makeScorecard(80));
    const history = loadHistory(dir);
    assert.equal(history.entries.length, 1);
  });

  it('handles malformed JSON gracefully', () => {
    const dir = makeTmpDir();
    fs.writeFileSync(path.join(dir, HISTORY_FILENAME), '{ bad json');
    const history = loadHistory(dir);
    assert.deepEqual(history.entries, []);
  });
});

describe('formatHistory', () => {
  it('shows message for empty history', () => {
    const output = formatHistory({ entries: [] });
    assert.ok(output.includes('No history recorded'));
  });

  it('includes sparkline for non-empty history', () => {
    const history = {
      entries: [
        { timestamp: '2025-01-01T00:00:00Z', grade: 'B', score: 80, ruleCount: 14, passCount: 10 },
        { timestamp: '2025-01-02T00:00:00Z', grade: 'B', score: 85, ruleCount: 14, passCount: 11 },
        { timestamp: '2025-01-03T00:00:00Z', grade: 'A', score: 95, ruleCount: 14, passCount: 13 },
      ],
    };
    const output = formatHistory(history);
    assert.ok(output.includes('Trend:'));
    assert.ok(output.includes('Latest:'));
    assert.ok(output.includes('95'));
  });

  it('shows recent entries', () => {
    const history = {
      entries: [
        { timestamp: '2025-01-01T00:00:00Z', grade: 'C', score: 70, ruleCount: 14, passCount: 8 },
        { timestamp: '2025-01-02T00:00:00Z', grade: 'A', score: 90, ruleCount: 14, passCount: 13 },
      ],
    };
    const output = formatHistory(history);
    assert.ok(output.includes('2025-01-01'));
    assert.ok(output.includes('2025-01-02'));
  });
});
