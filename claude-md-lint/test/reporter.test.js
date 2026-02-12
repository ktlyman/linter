'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { formatTerminal, formatJSON, formatSARIF } = require('../lib/reporter');

function makeScorecardFixture() {
  return {
    grade: 'B',
    score: 85,
    totalPoints: 85,
    maxPoints: 100,
    results: [
      {
        name: 'test-rule',
        description: 'A test rule',
        severity: 'warning',
        maxPoints: 10,
        score: 7,
        passed: true,
        message: 'Mostly OK',
        details: ['[line 5] Some detail'],
        status: 'warn',
        custom: false,
      },
      {
        name: 'pass-rule',
        description: 'A passing rule',
        severity: 'info',
        maxPoints: 10,
        score: 10,
        passed: true,
        message: 'All good',
        details: [],
        status: 'pass',
        custom: false,
      },
    ],
    suggestions: [
      { rule: 'test-rule', impact: 3, severity: 'warning', suggestion: 'Fix the thing' },
    ],
    files: [
      { path: 'CLAUDE.md', lineCount: 50, type: 'root' },
    ],
  };
}

describe('formatTerminal', () => {
  it('includes grade and score', () => {
    const output = formatTerminal(makeScorecardFixture());
    assert.ok(output.includes('B'));
    assert.ok(output.includes('85/100'));
  });

  it('shows verbose details when enabled', () => {
    const output = formatTerminal(makeScorecardFixture(), { verbose: true });
    assert.ok(output.includes('Some detail'));
  });

  it('hides details when not verbose', () => {
    const output = formatTerminal(makeScorecardFixture(), { verbose: false });
    assert.ok(!output.includes('Some detail'));
  });

  it('shows suggestions', () => {
    const output = formatTerminal(makeScorecardFixture());
    assert.ok(output.includes('Fix the thing'));
  });
});

describe('formatJSON', () => {
  it('returns valid JSON', () => {
    const output = formatJSON(makeScorecardFixture());
    const parsed = JSON.parse(output);
    assert.equal(parsed.grade, 'B');
    assert.equal(parsed.score, 85);
  });
});

describe('formatSARIF', () => {
  it('returns valid SARIF structure', () => {
    const output = formatSARIF(makeScorecardFixture(), '/tmp/repo');
    const parsed = JSON.parse(output);
    assert.equal(parsed.version, '2.1.0');
    assert.ok(parsed.runs);
    assert.ok(parsed.runs[0].tool.driver.name, 'claude-md-lint');
    assert.ok(parsed.runs[0].results.length > 0);
  });

  it('maps severity to SARIF levels', () => {
    const output = formatSARIF(makeScorecardFixture(), '/tmp/repo');
    const parsed = JSON.parse(output);
    const result = parsed.runs[0].results[0];
    assert.equal(result.level, 'warning');
  });

  it('extracts line numbers into locations', () => {
    const output = formatSARIF(makeScorecardFixture(), '/tmp/repo');
    const parsed = JSON.parse(output);
    const loc = parsed.runs[0].results[0].locations[0];
    assert.equal(loc.physicalLocation.region.startLine, 5);
  });
});
