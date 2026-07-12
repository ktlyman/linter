'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { formatExplanation, listRules, EXPLANATIONS } = require('../lib/explain');
const { loadRules } = require('../lib/scorer');

describe('formatExplanation', () => {
  it('returns formatted explanation for a valid rule', () => {
    const output = formatExplanation('context-budget');
    assert.ok(output.includes('context-budget'));
    assert.ok(output.includes('Why this matters'));
    assert.ok(output.includes('Good examples'));
    assert.ok(output.includes('Bad examples'));
    assert.ok(output.includes('Scoring'));
    assert.ok(output.includes('Auto-fixable'));
  });

  it('returns error message for unknown rule', () => {
    const output = formatExplanation('nonexistent-rule');
    assert.ok(output.includes('Unknown rule'));
    assert.ok(output.includes('nonexistent-rule'));
    assert.ok(output.includes('Available rules'));
  });

  it('includes every built-in rule in explanations', () => {
    const ruleNames = Object.keys(EXPLANATIONS);
    const builtInRuleNames = loadRules().map((rule) => rule.name);
    for (const name of builtInRuleNames) {
      assert.ok(ruleNames.includes(name), `${name} missing from explanations`);
    }
    assert.ok(ruleNames.includes('context-budget'));
    assert.ok(ruleNames.includes('link-path-validation'));
    assert.ok(ruleNames.includes('section-ordering'));
    assert.ok(ruleNames.includes('readability'));
    assert.ok(ruleNames.includes('cross-file-consistency'));
    assert.ok(ruleNames.includes('dangerous-command-patterns'));
  });
});

describe('listRules', () => {
  it('lists all available rules', () => {
    const output = listRules();
    assert.ok(output.includes('Available rules'));
    assert.ok(output.includes('context-budget'));
    assert.ok(output.includes('validation-commands'));
    assert.ok(output.includes('link-path-validation'));
  });

  it('marks fixable rules', () => {
    const output = listRules();
    assert.ok(output.includes('[fixable]'));
  });
});
