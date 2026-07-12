'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { score, loadRules, loadCustomRules } = require('../lib/scorer');
const { PRESETS } = require('../lib/config');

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

  it('rules have a stable positive point budget', () => {
    const rules = loadRules();
    const total = rules.reduce((sum, r) => sum + r.maxPoints, 0);
    assert.ok(total >= 140);
    assert.ok(rules.every((r) => r.maxPoints >= 0));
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

  it('core preset keeps hard-evidence rules and removes advisory rules', () => {
    const ctx = makeContext('# CLAUDE.md\n- Please be tidy\n');
    const sc = score(ctx, { config: PRESETS.core });
    const ruleNames = sc.results.map((r) => r.name);

    assert.ok(ruleNames.includes('validation-commands'));
    assert.ok(ruleNames.includes('validation-command-integrity'));
    assert.ok(ruleNames.includes('dangerous-command-patterns'));
    assert.ok(ruleNames.includes('secret-exposure'));
    assert.ok(!ruleNames.includes('instruction-signaling'));
    assert.ok(!ruleNames.includes('common-tasks'));
    assert.ok(!ruleNames.includes('security-invariants'));
  });

  it('generates suggestions for imperfect scores', () => {
    const ctx = makeContext('# Just a title\n');
    const sc = score(ctx);
    assert.ok(sc.suggestions.length > 0);
  });
});

// Captures console.error output while fn runs, returns the joined messages.
function withCapturedStderr(fn) {
  const original = console.error;
  const messages = [];
  console.error = (...args) => messages.push(args.join(' '));
  try {
    fn();
  } finally {
    console.error = original;
  }
  return messages;
}

// Writes a valid custom rule package under <root>/node_modules/<pkgName>.
function writeRulePackage(root, pkgName, ruleName) {
  const pkgDir = path.join(root, 'node_modules', ...pkgName.split('/'));
  fs.mkdirSync(pkgDir, { recursive: true });
  fs.writeFileSync(
    path.join(pkgDir, 'package.json'),
    JSON.stringify({ name: pkgName, main: 'index.js' })
  );
  fs.writeFileSync(
    path.join(pkgDir, 'index.js'),
    [
      "'use strict';",
      'module.exports = {',
      `  name: '${ruleName}',`,
      "  description: 'test rule',",
      "  severity: 'info',",
      '  maxPoints: 5,',
      "  check() { return { passed: true, score: 5, message: 'ok', details: [] }; },",
      '};',
      '',
    ].join('\n')
  );
  return pkgDir;
}

describe('loadCustomRules', () => {
  it('resolves an npm package name from the target repo node_modules', () => {
    // Simulates an npx/global install: the package lives in the linted
    // project's node_modules, not anywhere near the linter's own tree.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cml-pkg-base-'));
    writeRulePackage(tmp, '@myorg/claude-lint-rules-base', 'org-rule-base');
    try {
      const rules = loadCustomRules('@myorg/claude-lint-rules-base', tmp);
      assert.equal(rules.length, 1);
      assert.equal(rules[0].name, 'org-rule-base');
      assert.equal(rules[0]._custom, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('resolves an npm package name from process.cwd() node_modules', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cml-pkg-cwd-'));
    writeRulePackage(tmp, '@myorg/claude-lint-rules-cwd', 'org-rule-cwd');
    const originalCwd = process.cwd();
    try {
      process.chdir(tmp);
      const rules = loadCustomRules('@myorg/claude-lint-rules-cwd');
      assert.equal(rules.length, 1);
      assert.equal(rules[0].name, 'org-rule-cwd');
    } finally {
      process.chdir(originalCwd);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('warns instead of silently returning [] for an unresolvable package name', () => {
    let rules;
    const messages = withCapturedStderr(() => {
      rules = loadCustomRules('@myorg/definitely-not-installed-rules');
    });
    assert.deepEqual(rules, []);
    assert.ok(
      messages.some((m) => m.includes('@myorg/definitely-not-installed-rules')),
      `Expected a warning naming the package, got: ${JSON.stringify(messages)}`
    );
  });

  it('warns instead of silently returning [] for a nonexistent explicit path', () => {
    let rules;
    const messages = withCapturedStderr(() => {
      rules = loadCustomRules('./no-such-custom-rules-dir-xyz');
    });
    assert.deepEqual(rules, []);
    assert.ok(
      messages.some((m) => m.includes('no-such-custom-rules-dir-xyz')),
      `Expected a warning naming the path, got: ${JSON.stringify(messages)}`
    );
  });

  it('still loads rules from an explicit directory path', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cml-dir-'));
    fs.writeFileSync(
      path.join(tmp, 'dir-rule.js'),
      [
        "'use strict';",
        'module.exports = {',
        "  name: 'dir-rule',",
        "  description: 'test rule',",
        "  severity: 'info',",
        '  maxPoints: 5,',
        "  check() { return { passed: true, score: 5, message: 'ok', details: [] }; },",
        '};',
        '',
      ].join('\n')
    );
    try {
      const rules = loadCustomRules(tmp);
      assert.equal(rules.length, 1);
      assert.equal(rules[0].name, 'dir-rule');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
