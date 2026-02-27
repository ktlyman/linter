'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { score, loadRules } = require('../lib/scorer');

function makeContext(claudeMdContent) {
  return {
    repoPath: '/tmp/test-repo',
    claudeMd: claudeMdContent
      ? {
          path: '/tmp/test-repo/CLAUDE.md',
          relativePath: 'CLAUDE.md',
          content: claudeMdContent,
          lines: claudeMdContent.split('\n'),
          lineCount: claudeMdContent.split('\n').length,
        }
      : null,
    readmeMd: null,
    claudeDir: null,
    ruleFiles: [],
    subprojects: [],
  };
}

describe('loadRules', () => {
  it('loads all built-in rules', () => {
    const rules = loadRules();
    assert.ok(rules.length >= 10);
    for (const rule of rules) {
      assert.ok(rule.name, `Rule missing name`);
      assert.ok(rule.check, `Rule ${rule.name} missing check function`);
      assert.ok(typeof rule.maxPoints === 'number', `Rule ${rule.name} missing maxPoints`);
    }
  });

  it('rules sum to 140 maxPoints', () => {
    const rules = loadRules();
    const total = rules.reduce((sum, r) => sum + r.maxPoints, 0);
    assert.equal(total, 140);
  });
});

describe('score', () => {
  it('returns a scorecard with expected fields', () => {
    const ctx = makeContext('# CLAUDE.md\n- You MUST run `npm test`\n');
    const sc = score(ctx);
    assert.ok('grade' in sc);
    assert.ok('score' in sc);
    assert.ok('results' in sc);
    assert.ok('suggestions' in sc);
    assert.ok('files' in sc);
    assert.ok(Array.isArray(sc.results));
  });

  it('grades A for high-quality CLAUDE.md', () => {
    const content = [
      '# CLAUDE.md',
      '',
      '## Commands',
      '',
      '- You MUST run `npm test` before committing',
      '- You MUST run `npm run lint` to check code quality',
      '',
      '## Standards',
      '',
      '- You MUST NOT use var; instead, use const or let',
      '- You MUST NOT commit .env files; instead, use templates',
      '- You SHOULD keep functions small and focused',
      '- API keys and credentials MUST NEVER appear in source code',
      '- You MUST NOT log sensitive data; instead, redact in output',
      '',
      '## Error Handling',
      '',
      '- You MUST handle errors gracefully with try/catch',
      '- Use retry logic for transient failures',
      '',
      '## Testing',
      '',
      '- Use mocking for external dependencies',
      '- Integration tests should use test fixtures',
      '',
      '## Common Tasks',
      '',
      '1. Read `src/config.js` to understand settings',
      '2. Edit `src/routes.js` to add new endpoints',
      '',
      '## Known Constraints',
      '',
      '- MUST NOT use eval() because it breaks CSP',
      '- The parser breaks when given circular references',
      '',
    ].join('\n');
    const sc = score(makeContext(content));
    assert.ok(sc.score >= 90, `Expected A grade, got ${sc.grade} (${sc.score})`);
  });

  it('respects config to disable rules', () => {
    const ctx = makeContext('# CLAUDE.md\n');
    const config = { rules: { 'validation-commands': { enabled: false } } };
    const sc = score(ctx, { config });
    const vcResult = sc.results.find((r) => r.name === 'validation-commands');
    assert.equal(vcResult, undefined);
  });

  it('respects config ignore list', () => {
    const ctx = makeContext('# CLAUDE.md\n');
    const config = { ignore: ['staleness-signals'] };
    const sc = score(ctx, { config });
    const ssResult = sc.results.find((r) => r.name === 'staleness-signals');
    assert.equal(ssResult, undefined);
  });

  it('generates suggestions for imperfect scores', () => {
    const ctx = makeContext('# Just a title\n');
    const sc = score(ctx);
    assert.ok(sc.suggestions.length > 0);
  });

  it('scales scores when maxPoints is overridden via config', () => {
    const ctx = makeContext('# CLAUDE.md\n- You MUST run `npm test`\n');
    // Override validation-commands maxPoints to 20 (default is 15)
    const config = { rules: { 'validation-commands': { maxPoints: 20 } } };
    const sc = score(ctx, { config });
    const vcResult = sc.results.find((r) => r.name === 'validation-commands');
    assert.ok(vcResult, 'validation-commands result should exist');
    assert.equal(vcResult.maxPoints, 20);
    // Score should be scaled proportionally to the new maxPoints
    assert.ok(vcResult.score <= 20, `Score ${vcResult.score} should not exceed maxPoints 20`);
  });
});
