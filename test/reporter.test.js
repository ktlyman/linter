'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { formatTerminal, formatJSON, formatSARIF, formatMarkdown } = require('../lib/reporter');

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

describe('formatMarkdown', () => {
  it('produces valid markdown with grade header', () => {
    const output = formatMarkdown(makeScorecardFixture());
    assert.ok(output.includes('## claude-md-lint: B (85/100)'));
  });

  it('includes rules table', () => {
    const output = formatMarkdown(makeScorecardFixture());
    assert.ok(output.includes('| Rule | Score | Status |'));
    assert.ok(output.includes('| test-rule |'));
    assert.ok(output.includes(':warning:'));
    assert.ok(output.includes(':white_check_mark:'));
  });

  it('includes files section', () => {
    const output = formatMarkdown(makeScorecardFixture());
    assert.ok(output.includes('### Files'));
    assert.ok(output.includes('CLAUDE.md'));
  });

  it('includes suggestions', () => {
    const output = formatMarkdown(makeScorecardFixture());
    assert.ok(output.includes('### Top Suggestions'));
    assert.ok(output.includes('Fix the thing'));
  });

  it('shows diff mode info when present', () => {
    const sc = makeScorecardFixture();
    sc.diffMode = true;
    sc.diffBase = 'main';
    sc.changedLineCount = 5;
    const output = formatMarkdown(sc);
    assert.ok(output.includes('diff mode'));
    assert.ok(output.includes('main'));
  });

  it('shows detected format when not claude', () => {
    const sc = makeScorecardFixture();
    sc.detectedFormat = 'cursorrules';
    const output = formatMarkdown(sc);
    assert.ok(output.includes('Cursor'));
  });
});
