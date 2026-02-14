'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseSuppressions } = require('../lib/suppression');

describe('parseSuppressions', () => {
  it('returns a function', () => {
    const fn = parseSuppressions('hello');
    assert.equal(typeof fn, 'function');
  });

  it('suppresses nothing by default', () => {
    const fn = parseSuppressions('line 1\nline 2\nline 3');
    assert.equal(fn('some-rule', 1), false);
    assert.equal(fn('some-rule', 2), false);
  });

  it('handles disable-line for a specific rule', () => {
    const content = 'line 1\n<!-- lint-disable-line my-rule -->\nline 3';
    const fn = parseSuppressions(content);
    assert.equal(fn('my-rule', 2), true);
    assert.equal(fn('my-rule', 1), false);
    assert.equal(fn('other-rule', 2), false);
  });

  it('handles disable-next-line', () => {
    const content = '<!-- lint-disable-next-line my-rule -->\nThis line is suppressed\nThis is not';
    const fn = parseSuppressions(content);
    assert.equal(fn('my-rule', 2), true);
    assert.equal(fn('my-rule', 3), false);
  });

  it('handles block disable/enable', () => {
    const content = [
      'line 1',
      '<!-- lint-disable my-rule -->',
      'suppressed line',
      'also suppressed',
      '<!-- lint-enable my-rule -->',
      'not suppressed',
    ].join('\n');
    const fn = parseSuppressions(content);
    assert.equal(fn('my-rule', 1), false);
    assert.equal(fn('my-rule', 3), true);
    assert.equal(fn('my-rule', 4), true);
    assert.equal(fn('my-rule', 6), false);
  });

  it('handles wildcard suppression (no rule name)', () => {
    const content = [
      'line 1',
      '<!-- lint-disable -->',
      'suppressed for all rules',
      '<!-- lint-enable -->',
      'not suppressed',
    ].join('\n');
    const fn = parseSuppressions(content);
    assert.equal(fn('any-rule', 3), true);
    assert.equal(fn('another-rule', 3), true);
    assert.equal(fn('any-rule', 5), false);
  });

  it('handles wildcard disable-line', () => {
    const content = 'line 1\n<!-- lint-disable-line -->\nline 3';
    const fn = parseSuppressions(content);
    assert.equal(fn('any-rule', 2), true);
    assert.equal(fn('any-rule', 1), false);
  });
});
