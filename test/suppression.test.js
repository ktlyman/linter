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

  it('bare lint-enable ends rule-specific block disables', () => {
    const content = [
      '<!-- lint-disable readability -->',
      'suppressed line',
      '<!-- lint-enable -->',
      'not suppressed',
      'still not suppressed',
    ].join('\n');
    const fn = parseSuppressions(content);
    assert.equal(fn('readability', 2), true);
    assert.equal(fn('readability', 4), false);
    assert.equal(fn('readability', 5), false);
  });

  it('bare lint-enable ends multiple active disables at once', () => {
    const content = [
      '<!-- lint-disable rule-a -->',
      '<!-- lint-disable rule-b -->',
      '<!-- lint-disable -->',
      'suppressed for everything',
      '<!-- lint-enable -->',
      'nothing suppressed here',
    ].join('\n');
    const fn = parseSuppressions(content);
    assert.equal(fn('rule-a', 4), true);
    assert.equal(fn('rule-b', 4), true);
    assert.equal(fn('rule-c', 4), true);
    assert.equal(fn('rule-a', 6), false);
    assert.equal(fn('rule-b', 6), false);
    assert.equal(fn('rule-c', 6), false);
  });

  it('rule-specific lint-enable does not end an active wildcard disable', () => {
    const content = [
      '<!-- lint-disable -->',
      'suppressed for all rules',
      '<!-- lint-enable my-rule -->',
      'wildcard still suppresses everything',
    ].join('\n');
    const fn = parseSuppressions(content);
    assert.equal(fn('my-rule', 2), true);
    assert.equal(fn('my-rule', 4), true);
    assert.equal(fn('other-rule', 4), true);
  });

  it('rule-specific lint-enable leaves other rule-specific disables active', () => {
    const content = [
      '<!-- lint-disable rule-a -->',
      '<!-- lint-disable rule-b -->',
      'both suppressed',
      '<!-- lint-enable rule-a -->',
      'only rule-b suppressed',
    ].join('\n');
    const fn = parseSuppressions(content);
    assert.equal(fn('rule-a', 3), true);
    assert.equal(fn('rule-b', 3), true);
    assert.equal(fn('rule-a', 5), false);
    assert.equal(fn('rule-b', 5), true);
  });
});

describe('suppression comments with rationale text', () => {
  it('parses a rule-specific disable-line with a trailing rationale', () => {
    const isSup = parseSuppressions('a\n`sudo x` <!-- lint-disable-line dangerous-command-patterns (deliberate one-time provisioning) -->\nb');
    assert.equal(isSup('dangerous-command-patterns', 2), true);
    assert.equal(isSup('secret-exposure', 2), false);
  });

  it('parses a bare disable-line with a rationale as wildcard', () => {
    const isSup = parseSuppressions('x <!-- lint-disable-line -- reviewed 2026-07 -->');
    assert.equal(isSup('any-rule', 1), true);
  });

  it('parses disable-next-line with rationale', () => {
    const isSup = parseSuppressions('<!-- lint-disable-next-line staleness-signals (intentional TODO) -->\n- TODO: keep');
    assert.equal(isSup('staleness-signals', 2), true);
  });

  it('block disable with rationale still ends at lint-enable', () => {
    const isSup = parseSuppressions([
      '<!-- lint-disable readability (long table ahead) -->',
      'suppressed line',
      '<!-- lint-enable readability -->',
      'active line',
    ].join('\n'));
    assert.equal(isSup('readability', 2), true);
    assert.equal(isSup('readability', 4), false);
  });
});
