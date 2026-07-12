'use strict';

// Robustness / fuzz-stress suite for the commit-gate linter.
//
// This project runs in a pre-commit hook on every tracked repo, so a single
// rule that hangs or throws on adversarial input would wedge the gate. These
// tests drive EVERY built-in rule (loaded exactly as the scorer loads them)
// against a battery of hostile inputs — multi-megabyte single lines, tens of
// thousands of backticks/brackets, deep nesting, non-ASCII, binary bytes,
// empty files — and against malformed context shapes, asserting each rule
// returns within a generous wall-clock bound and never throws. A final block
// asserts ordinary small fixtures are unaffected by the hardening.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { loadRules } = require('../lib/scorer');
const { parseRepo } = require('../lib/parser');
const instructionContradictions = require('../lib/rules/instruction-contradictions');

const RULES = loadRules();
// Generous bound: on this hardware the worst rule/input measured ~80ms, so
// 1000ms leaves huge headroom while still catching quadratic/exponential
// blow-ups (which run for seconds-to-hours before this trips).
const TIME_BUDGET_MS = 1000;

// A megabyte-scale constant: large enough that any super-linear regex would
// visibly blow past the time budget, small enough to keep the suite quick.
const BIG = 2 * 1024 * 1024;

/**
 * Builds a parser-faithful context: whenever claudeMd exists, `content` is a
 * string and `lines`/`lineCount` are derived from it, exactly as the parser
 * guarantees. sourceGraph is present-but-empty so getInstructionSources-based
 * rules fall back to the primary file and actually scan the hostile content.
 */
function makeContext(content, overrides = {}) {
  const lines = content.split('\n');
  return {
    repoPath: os.tmpdir(),
    scope: 'repo',
    detectedFormat: 'claude',
    claudeMd: { path: '/x/CLAUDE.md', relativePath: 'CLAUDE.md', content, lines, lineCount: lines.length },
    readmeMd: null,
    ruleFiles: [],
    agentFiles: [],
    sourceGraph: { sources: [], mcpServers: [], skills: [], hookConfigs: [], summary: {} },
    sources: [],
    ...overrides,
  };
}

const ADVERSARIAL_INPUTS = {
  'empty-file': makeContext(''),
  'blank-lines': makeContext('\n'.repeat(50000)),
  'giant-single-line': makeContext('a'.repeat(BIG)),
  // The exact shape that used to blow up MANAGER_USE_NOT quadratically.
  'giant-line-of-spaces': makeContext('- use uv ' + ' '.repeat(BIG) + 'x'),
  'tens-of-thousands-of-backticks': makeContext('- ' + '`x`'.repeat(100000)),
  'thousands-of-open-backticks': makeContext('- ' + '`'.repeat(300000)),
  'thousands-of-brackets': makeContext('- ' + '(['.repeat(150000) + ']'.repeat(150000)),
  'giant-backticked-path': makeContext('- see `' + 'a'.repeat(BIG) + '.js`'),
  'many-parent-traversals': makeContext('- go to ' + '../'.repeat(300000) + 'etc/passwd'),
  'deeply-nested-bullets': makeContext(
    Array.from({ length: 10000 }, (_, i) => ' '.repeat(i % 80) + '- item ' + i).join('\n')
  ),
  'many-code-fences': makeContext(Array.from({ length: 40000 }, () => '```').join('\n')),
  'unterminated-code-fence': makeContext('```\n' + 'code line\n'.repeat(20000)),
  'non-ascii': makeContext('- ' + '\u{1F600}中文́​'.repeat(80000)),
  'binary-ish-bytes': makeContext('- ' + '\x00\x01\x02\x07\x1b\x7f\xff'.repeat(80000)),
  'many-must-commands': makeContext(
    Array.from({ length: 8000 }, () => '- You MUST run `npm test` and read `src/x.js`').join('\n')
  ),
  'use-not-far-apart': makeContext('- use uv, ' + 'word '.repeat(100000) + 'not npm'),
  'crlf-everywhere': makeContext('- MUST run `npm test`\r\n'.repeat(20000)),
};

test('every built-in rule survives adversarial content within the time budget', () => {
  assert.ok(RULES.length >= 20, `expected the full rule set, got ${RULES.length}`);
  for (const [inputName, context] of Object.entries(ADVERSARIAL_INPUTS)) {
    for (const rule of RULES) {
      const start = process.hrtime.bigint();
      let result;
      assert.doesNotThrow(() => { result = rule.check(context); },
        `rule "${rule.name}" threw on input "${inputName}"`);
      const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
      assert.ok(elapsedMs < TIME_BUDGET_MS,
        `rule "${rule.name}" took ${elapsedMs.toFixed(0)}ms on input "${inputName}" (budget ${TIME_BUDGET_MS}ms)`);
      assert.ok(result && typeof result === 'object', `rule "${rule.name}" returned no result on "${inputName}"`);
      assert.equal(typeof result.score, 'number', `rule "${rule.name}" returned non-numeric score on "${inputName}"`);
      assert.equal(typeof result.passed, 'boolean', `rule "${rule.name}" returned non-boolean passed on "${inputName}"`);
      assert.ok(Number.isFinite(result.score), `rule "${rule.name}" returned non-finite score on "${inputName}"`);
    }
  }
});

// Malformed context shapes: a rule must degrade to a sensible pass/skip on its
// own, not lean on the scorer's try/catch. These mirror how the parser could
// hand a rule a partial context (missing arrays, no primary file, garbage
// content) — whenever claudeMd exists here, `lines` is still an array, exactly
// as the parser guarantees.
const md = (content, lines) => ({
  relativePath: 'CLAUDE.md',
  content,
  lines: lines || (typeof content === 'string' ? content.split('\n') : ['']),
  lineCount: (lines || (typeof content === 'string' ? content.split('\n') : [''])).length,
});

const MALFORMED_CONTEXTS = {
  'empty-object': {},
  'bare-repoPath': { repoPath: os.tmpdir() },
  'null-claudeMd': { repoPath: os.tmpdir(), claudeMd: null, ruleFiles: [], sourceGraph: null },
  'empty-content': { repoPath: os.tmpdir(), claudeMd: md(''), ruleFiles: [], sourceGraph: null },
  'missing-ruleFiles': { repoPath: os.tmpdir(), claudeMd: md('# hi\n- MUST run `npm test`'), sourceGraph: null },
  'missing-sourceGraph': { repoPath: os.tmpdir(), claudeMd: md('- use `npm test`'), ruleFiles: [] },
  'non-string-content': { repoPath: os.tmpdir(), claudeMd: md(12345, ['- MUST run `npm test`']), ruleFiles: [], sourceGraph: null },
  'object-content': { repoPath: os.tmpdir(), claudeMd: md({}, ['- use `npm test`']), ruleFiles: [], sourceGraph: { sources: [], mcpServers: [] } },
};

test('every built-in rule degrades gracefully on malformed contexts', () => {
  for (const [shapeName, context] of Object.entries(MALFORMED_CONTEXTS)) {
    for (const rule of RULES) {
      let result;
      assert.doesNotThrow(() => { result = rule.check(context); },
        `rule "${rule.name}" threw on malformed context "${shapeName}"`);
      assert.ok(result && typeof result.score === 'number' && typeof result.passed === 'boolean',
        `rule "${rule.name}" returned an invalid result on "${shapeName}": ${JSON.stringify(result)}`);
    }
  }
});

test('the previously-quadratic manager clause is now linear (ReDoS regression)', () => {
  // Pre-fix, MANAGER_USE_NOT ran O(n^2) on "use <mgr> " + spaces and would hang
  // the commit gate on a large line. This asserts it now finishes fast.
  const context = makeContext('- use uv ' + ' '.repeat(BIG) + 'not really relevant');
  const start = process.hrtime.bigint();
  instructionContradictions.check(context);
  const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
  assert.ok(elapsedMs < TIME_BUDGET_MS, `instruction-contradictions took ${elapsedMs.toFixed(0)}ms on a 2MB spaces line`);
});

test('normal fixtures are unaffected by the hardening', () => {
  // The regex rewrite must still flag a genuine manager contradiction...
  const conflicting = makeContext(
    '# Rules\n\n- Use pnpm, not npm, for all package operations\n- Run `npm install` if the lockfile is stale\n'
  );
  const flagged = instructionContradictions.check(conflicting);
  assert.equal(flagged.passed, false);
  assert.match(flagged.message, /contradiction/i);

  // ...and must NOT invent a contradiction where none exists.
  const benign = makeContext('# Rules\n\n- Run `npm install` after cloning\n- Use `npm test` before committing\n');
  const clean = instructionContradictions.check(benign);
  assert.equal(clean.passed, true);
  assert.equal(clean.score, instructionContradictions.maxPoints);

  // A content-dereferencing rule (guarded for non-string content) still scans
  // ordinary content normally.
  const readability = RULES.find((r) => r.name === 'readability');
  const readable = readability.check(makeContext('# Title\n\n- A short, clear bullet.\n- Another short bullet.\n'));
  assert.equal(readable.passed, true);
});

test('the content-type guard treats non-string content as no-file, not a crash', () => {
  // Spot-check a guarded content-dereferencing rule: garbage content yields the
  // same "no agent instruction file" degradation as a genuinely absent file.
  const readability = RULES.find((r) => r.name === 'readability');
  const garbage = readability.check({ repoPath: os.tmpdir(), claudeMd: md(42, ['x']), ruleFiles: [], sourceGraph: null });
  const absent = readability.check({ repoPath: os.tmpdir(), claudeMd: null, ruleFiles: [], sourceGraph: null });
  assert.equal(garbage.passed, absent.passed);
  assert.equal(garbage.score, absent.score);
});

test('GEMINI.md is detected as a first-class agent format (parity with source-graph)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'robustness-gemini-'));
  try {
    fs.writeFileSync(path.join(dir, 'GEMINI.md'), '# Gemini\n\n- You MUST run `npm test`\n');
    const context = parseRepo(dir);
    assert.equal(context.detectedFormat, 'gemini');
    assert.ok(context.claudeMd);
    assert.equal(context.claudeMd.relativePath, 'GEMINI.md');
    assert.ok(context.agentFiles.some((f) => f.format === 'gemini' && f.label === 'Gemini'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GEMINI.md yields to CLAUDE.md when both exist (auto-detect precedence)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'robustness-precedence-'));
  try {
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Claude\n\n- You MUST run `npm test`\n');
    fs.writeFileSync(path.join(dir, 'GEMINI.md'), '# Gemini\n\n- You MUST run `npm test`\n');
    const context = parseRepo(dir);
    assert.equal(context.detectedFormat, 'claude');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
