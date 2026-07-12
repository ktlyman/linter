'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseDiffLineNumbers, filterByDiff, isSafeGitRef } = require('../lib/diff');

describe('parseDiffLineNumbers', () => {
  it('parses added lines from a unified diff', () => {
    const diff = [
      '--- a/CLAUDE.md',
      '+++ b/CLAUDE.md',
      '@@ -1,3 +1,5 @@',
      ' # Title',
      '+- New rule 1',
      '+- New rule 2',
      ' - Existing rule',
      ' ',
    ].join('\n');

    const changed = parseDiffLineNumbers(diff);
    assert.ok(changed.has(2));
    assert.ok(changed.has(3));
    assert.ok(!changed.has(1));
    assert.ok(!changed.has(4));
  });

  it('handles multiple hunks', () => {
    const diff = [
      '--- a/CLAUDE.md',
      '+++ b/CLAUDE.md',
      '@@ -1,2 +1,3 @@',
      ' # Title',
      '+- Added at line 2',
      ' - Old line',
      '@@ -10,2 +11,3 @@',
      ' ## Section',
      '+- Added at line 12',
      ' - Another old line',
    ].join('\n');

    const changed = parseDiffLineNumbers(diff);
    assert.ok(changed.has(2));
    assert.ok(changed.has(12));
    assert.ok(!changed.has(1));
    assert.ok(!changed.has(3));
  });

  it('handles removed lines without shifting', () => {
    const diff = [
      '--- a/CLAUDE.md',
      '+++ b/CLAUDE.md',
      '@@ -1,4 +1,3 @@',
      ' # Title',
      '-- Removed line',
      ' - Kept line',
      ' ',
    ].join('\n');

    const changed = parseDiffLineNumbers(diff);
    assert.equal(changed.size, 0);
  });

  it('returns empty set for empty diff', () => {
    const changed = parseDiffLineNumbers('');
    assert.equal(changed.size, 0);
  });
});

describe('filterByDiff', () => {
  function makeScorecard(results) {
    const totalScore = results.reduce((s, r) => s + r.score, 0);
    const totalMax = results.reduce((s, r) => s + r.maxPoints, 0);
    const finalScore = totalMax > 0 ? Math.round((totalScore / totalMax) * 100) : 0;
    return {
      grade: finalScore >= 90 ? 'A' : 'B',
      score: finalScore,
      totalPoints: totalScore,
      maxPoints: totalMax,
      results,
      suggestions: [],
      files: [],
    };
  }

  it('filters out violations not on changed lines', () => {
    const scorecard = makeScorecard([
      {
        name: 'test-rule',
        score: 5,
        maxPoints: 10,
        passed: false,
        status: 'fail',
        details: [{ file: 'CLAUDE.md', line: 5, message: 'issue on line 5' }, { file: 'CLAUDE.md', line: 10, message: 'issue on line 10' }],
      },
    ]);

    const changedLines = new Set([5]);
    const filtered = filterByDiff(scorecard, changedLines);
    assert.equal(filtered.results[0].details.length, 1);
    assert.equal(filtered.results[0].details[0].line, 5);
    assert.ok(filtered.diffMode);
  });

  it('marks rule as passed when all violations are filtered', () => {
    const scorecard = makeScorecard([
      {
        name: 'test-rule',
        score: 5,
        maxPoints: 10,
        passed: false,
        status: 'fail',
        details: [{ file: 'CLAUDE.md', line: 5, message: 'old issue' }],
      },
    ]);

    const changedLines = new Set([20]);
    const filtered = filterByDiff(scorecard, changedLines);
    assert.equal(filtered.results[0].passed, true);
    assert.equal(filtered.results[0].score, 10);
    assert.equal(filtered.results[0].status, 'pass');
  });

  it('keeps rules without line-specific details unchanged', () => {
    const scorecard = makeScorecard([
      {
        name: 'file-level-rule',
        score: 3,
        maxPoints: 10,
        passed: false,
        status: 'fail',
        details: [],
      },
    ]);

    const changedLines = new Set([1]);
    const filtered = filterByDiff(scorecard, changedLines);
    assert.equal(filtered.results[0].score, 3);
    assert.equal(filtered.results[0].status, 'fail');
  });

  it('filters all pre-existing violations when the file is unchanged', () => {
    const scorecard = makeScorecard([
      {
        name: 'test-rule',
        score: 5,
        maxPoints: 10,
        passed: false,
        status: 'fail',
        details: [{ file: 'CLAUDE.md', line: 5, message: 'issue' }],
      },
    ]);

    const filtered = filterByDiff(scorecard, new Set());
    assert.equal(filtered.results[0].details.length, 0);
    assert.equal(filtered.results[0].score, 10);
    assert.equal(filtered.results[0].status, 'pass');
  });

  it('drops findings located in files other than the diffed file', () => {
    const scorecard = makeScorecard([
      {
        name: 'test-rule',
        score: 5,
        maxPoints: 10,
        passed: false,
        status: 'fail',
        details: [
          { file: 'CLAUDE.md', line: 5, message: 'on changed line' },
          { file: '.claude/rules/deploy.md', line: 5, message: 'other file' },
        ],
      },
    ]);

    const filtered = filterByDiff(scorecard, new Set([5]), 'CLAUDE.md');
    assert.equal(filtered.results[0].details.length, 1);
    assert.equal(filtered.results[0].details[0].file, 'CLAUDE.md');
  });

  it('recalculates grade after filtering', () => {
    const scorecard = makeScorecard([
      {
        name: 'rule-a',
        score: 5,
        maxPoints: 10,
        passed: false,
        status: 'fail',
        details: [{ file: 'CLAUDE.md', line: 5, message: 'old issue not on changed line' }],
      },
      {
        name: 'rule-b',
        score: 10,
        maxPoints: 10,
        passed: true,
        status: 'pass',
        details: [],
      },
    ]);

    const changedLines = new Set([99]);
    const filtered = filterByDiff(scorecard, changedLines);
    assert.equal(filtered.score, 100);
    assert.equal(filtered.grade, 'A');
  });
});

describe('isSafeGitRef', () => {
  it('accepts common git refs', () => {
    assert.equal(isSafeGitRef('main'), true);
    assert.equal(isSafeGitRef('origin/main'), true);
    assert.equal(isSafeGitRef('HEAD~1'), true);
  });

  it('rejects option-like or shell-like refs', () => {
    assert.equal(isSafeGitRef('--no-index'), false);
    assert.equal(isSafeGitRef('main; echo nope'), false);
  });
});
