'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { validateRule } = require('../lib/scorer');

describe('validateRule', () => {
  it('accepts a valid rule', () => {
    const result = validateRule({
      name: 'test-rule',
      description: 'A test rule',
      severity: 'warning',
      maxPoints: 5,
      check: () => ({ passed: true, score: 5, message: 'ok', details: [] }),
    }, 'test-rule.js');
    assert.equal(result.valid, true);
  });

  it('rejects non-object', () => {
    const result = validateRule(null, 'test.js');
    assert.equal(result.valid, false);
    assert.ok(result.reason.includes('object'));
  });

  it('rejects missing required field', () => {
    const result = validateRule({ name: 'test', description: 'a' }, 'test.js');
    assert.equal(result.valid, false);
    assert.ok(result.reason.includes('Missing required field'));
  });

  it('rejects non-function check', () => {
    const result = validateRule({
      name: 'test', description: 'a', severity: 'error', maxPoints: 5, check: 'not-a-fn',
    }, 'test.js');
    assert.equal(result.valid, false);
    assert.ok(result.reason.includes('function'));
  });

  it('rejects negative maxPoints', () => {
    const result = validateRule({
      name: 'test', description: 'a', severity: 'error', maxPoints: -1, check: () => {},
    }, 'test.js');
    assert.equal(result.valid, false);
    assert.ok(result.reason.includes('maxPoints'));
  });

  it('rejects invalid severity', () => {
    const result = validateRule({
      name: 'test', description: 'a', severity: 'critical', maxPoints: 5, check: () => {},
    }, 'test.js');
    assert.equal(result.valid, false);
    assert.ok(result.reason.includes('severity'));
  });
});
