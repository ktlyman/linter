'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { applyFixes } = require('../lib/fixer');

function makeContext(content) {
  return {
    claudeMd: {
      path: '/tmp/test/CLAUDE.md',
      content,
      lines: content.split('\n'),
      lineCount: content.split('\n').length,
    },
  };
}

describe('applyFixes', () => {
  it('removes TODO markers', () => {
    const ctx = makeContext('- TODO: write tests\n- Regular line\n');
    const results = [
      { name: 'staleness-signals', score: 4, maxPoints: 5 },
    ];
    const { content, fixes } = applyFixes(ctx, results);
    assert.ok(!content.includes('TODO'));
    assert.ok(fixes.length > 0);
  });

  it('does not fix rules at full score', () => {
    const ctx = makeContext('- MUST run tests\n');
    const results = [
      { name: 'staleness-signals', score: 5, maxPoints: 5 },
    ];
    const { fixes } = applyFixes(ctx, results);
    assert.equal(fixes.length, 0);
  });

  it('adds instead guidance to negative-only rules', () => {
    const ctx = makeContext('- NEVER use eval\n');
    const results = [
      { name: 'positive-negative-examples', score: 5, maxPoints: 10 },
    ];
    const { content, fixes } = applyFixes(ctx, results);
    assert.ok(content.includes('instead'));
    assert.ok(fixes.length > 0);
  });
});
