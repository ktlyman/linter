'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { saveBaseline, loadBaseline, compareBaseline, formatBaselineDiff } = require('../lib/baseline');

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lint-baseline-'));
}

function makeScorecard(score, results) {
  return {
    grade: score >= 90 ? 'A' : score >= 80 ? 'B' : 'C',
    score,
    results: results || [
      { name: 'rule-a', score: 8, maxPoints: 10, status: 'warn' },
      { name: 'rule-b', score: 10, maxPoints: 10, status: 'pass' },
    ],
  };
}

describe('saveBaseline', () => {
  it('writes a baseline file', () => {
    const dir = makeTmpDir();
    const sc = makeScorecard(85);
    const filePath = saveBaseline(dir, sc);
    assert.ok(fs.existsSync(filePath));
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.equal(data.score, 85);
    assert.ok(data.timestamp);
  });
});

describe('loadBaseline', () => {
  it('returns null when no baseline exists', () => {
    const dir = makeTmpDir();
    assert.equal(loadBaseline(dir), null);
  });

  it('loads a previously saved baseline', () => {
    const dir = makeTmpDir();
    saveBaseline(dir, makeScorecard(90));
    const baseline = loadBaseline(dir);
    assert.equal(baseline.score, 90);
  });
});

describe('compareBaseline', () => {
  it('detects improvements', () => {
    const baseline = { grade: 'B', score: 80, rules: { 'rule-a': { score: 5, maxPoints: 10 } } };
    const scorecard = makeScorecard(90, [{ name: 'rule-a', score: 8, maxPoints: 10, status: 'warn' }]);
    const diff = compareBaseline(scorecard, baseline);
    assert.equal(diff.scoreDelta, 10);
    assert.equal(diff.improved.length, 1);
  });

  it('detects regressions', () => {
    const baseline = { grade: 'A', score: 95, rules: { 'rule-a': { score: 10, maxPoints: 10 } } };
    const scorecard = makeScorecard(80, [{ name: 'rule-a', score: 5, maxPoints: 10, status: 'fail' }]);
    const diff = compareBaseline(scorecard, baseline);
    assert.ok(diff.scoreDelta < 0);
    assert.equal(diff.regressed.length, 1);
  });

  it('detects new rules', () => {
    const baseline = { grade: 'B', score: 80, rules: {} };
    const scorecard = makeScorecard(85, [{ name: 'new-rule', score: 5, maxPoints: 10, status: 'warn' }]);
    const diff = compareBaseline(scorecard, baseline);
    assert.equal(diff.added.length, 1);
  });
});

describe('formatBaselineDiff', () => {
  it('formats improvement diff', () => {
    const diff = {
      scoreDelta: 10,
      gradeBefore: 'B',
      gradeAfter: 'A',
      improved: [{ name: 'rule-a', before: 5, after: 10, maxPoints: 10, delta: 5 }],
      regressed: [],
      unchanged: [],
      added: [],
      removed: [],
    };
    const output = formatBaselineDiff(diff);
    assert.ok(output.includes('rule-a'));
    assert.ok(output.includes('+10'));
  });
});
