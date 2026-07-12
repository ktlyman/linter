'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseRepo } = require('../lib/parser');
const rule = require('../lib/rules/actionability');

function makeTmpDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-lint-actionability-'));
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(dir, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
  return dir;
}

function detailText(d) {
  if (typeof d === 'string') return d;
  return [d.file, d.line, d.message, d.excerpt].filter((v) => v != null).join(' ');
}

// A file with enough concrete bullets to clear MIN_SUBSTANTIVE_BULLETS, so the
// vague bullets under test are what tips scoring — not file size.
const CONCRETE_FILLER = [
  '- Run `npm test` before every commit',
  '- Edit `lib/parser.js` to add a new format',
  '- You MUST keep `index.js` under 150 lines',
  '- Deploy with `forge deploy staging`',
  '- Configure the port in `forge/run.sh`, never hardcode it',
  '- Resolve all paths against `repoPath`',
].join('\n');

describe('actionability rule', () => {
  it('flags several vague platitude bullets', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Guide',
        '- Write clean code and use good naming',
        '- Be careful with auth and handle errors properly',
        '- Follow best practices and keep it simple',
        '- Make sure to validate things appropriately',
        '- Keep the code readable and maintainable',
        '- Refactor as needed to stay reasonable',
      ].join('\n'),
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
    assert.ok(result.score < 5);
    assert.ok(result.details.length >= 4, 'should flag most vague bullets');
    assert.ok(result.details.every((d) => detailText(d).includes('Vague instruction')));
  });

  it('does not flag concrete bullets', () => {
    const dir = makeTmpDir({ 'CLAUDE.md': `# Guide\n${CONCRETE_FILLER}` });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
    assert.equal(result.details.filter((d) => detailText(d).includes('Vague')).length, 0);
  });

  it('treats a soft word as concrete when a real anchor is present', () => {
    // Each bullet uses a lexicon word BUT carries a concrete signal, so none
    // should be flagged: backtick, number+MUST, path, command.
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Guide',
        '- You MUST keep `index.js` under 150 lines even when it feels clean',
        '- Handle errors properly by wrapping `fs.readFileSync` in try/catch',
        '- Keep it simple: `lib/rules/` holds one rule per file',
        '- Make sure to run `npm test` before pushing',
        '- Write readable code — see `lib/reporter.js` for the house style',
        '- Be careful: `git push --force` is banned on `main`',
      ].join('\n'),
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('does not penalize tiny files below the substantive-bullet floor', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Guide',
        '- Write clean code and use good naming',
        '- Follow best practices and keep it simple',
      ].join('\n'),
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('returns full score for an empty instruction file', () => {
    const dir = makeTmpDir({ 'CLAUDE.md': '# Guide\n\nSome prose with no bullets at all.\n' });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('returns full score when no instruction file is present', () => {
    const dir = makeTmpDir({ 'README.md': '# Readme' });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
    assert.equal(result.score, 0);
  });

  it('ignores vague words inside fenced code blocks', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Guide',
        CONCRETE_FILLER,
        '',
        '```md',
        '- write clean code',
        '- follow best practices',
        '- keep it simple and be careful',
        '- handle errors properly and appropriately',
        '```',
      ].join('\n'),
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('does not flag prose paragraphs, only bullets', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Guide',
        'Please write clean code and follow best practices; be careful and keep it simple.',
        'The team appreciates readable, maintainable, robust, sensible work done properly.',
        CONCRETE_FILLER,
      ].join('\n'),
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('flags numbered-list bullets, not just dashes', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Guide',
        '1. Write clean code and use good naming',
        '2. Follow best practices and be careful',
        '3. Keep it simple and readable',
        '4. Handle errors properly and appropriately',
        '5. Refactor as needed to stay reasonable',
        '6. Keep everything maintainable and robust',
      ].join('\n'),
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
    assert.ok(result.score < 5);
    assert.ok(result.details.some((d) => detailText(d).includes('Vague')));
  });

  it('does not flag readable compounds or "readable by" phrasing (regression)', () => {
    // "readable" was removed from the vague lexicon: \b treats "-" as a word
    // boundary, so machine-readable/human-readable used to fire.
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Guide',
        CONCRETE_FILLER,
        '- Emit machine-readable output when logging structured events',
        '- Keep error text human-readable for support staff',
        '- Alt text keeps images readable by screen readers',
      ].join('\n'),
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
    assert.equal(result.details.filter((d) => detailText(d).includes('Vague')).length, 0);
  });

  it('flags "Make sure to" and "Go over" platitudes (bare make/go are not command signals)', () => {
    // Bare \bmake\b and \bgo\b used to sit in the concrete COMMAND list, so
    // the English verbs excused these bullets and the "make sure to" lexicon
    // entry was dead code.
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Guide',
        CONCRETE_FILLER,
        '- Make sure to handle edge cases gracefully',
        '- Make sure to think about performance and scalability',
        '- Go over the diff and follow best practices',
      ].join('\n'),
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
    assert.ok(result.score < 5);
    assert.ok(result.details.some((d) => detailText(d).includes('Make sure to handle edge cases gracefully')));
    assert.ok(result.details.some((d) => detailText(d).includes('Go over the diff')));
  });

  it('keeps backticked make invocations concrete', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Guide',
        CONCRETE_FILLER,
        '- Run `make lint` before commit',
      ].join('\n'),
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('does not flag "when possible" on concrete technique bullets (regression)', () => {
    // "possible" was dropped from the when-{...} alternation; it routinely
    // qualifies concrete techniques rather than signaling vagueness.
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Guide',
        CONCRETE_FILLER,
        '- Use streaming parsers when possible to keep memory flat',
        '- Batch writes when possible to reduce disk churn',
      ].join('\n'),
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
    assert.equal(result.details.filter((d) => detailText(d).includes('Vague')).length, 0);
  });

  it('still flags "when appropriate" and "when necessary"', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Guide',
        CONCRETE_FILLER,
        '- Add caching when appropriate for the workload',
        '- Refactor helpers when necessary during feature work',
      ].join('\n'),
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => detailText(d).includes('when appropriate')));
    assert.ok(result.details.some((d) => detailText(d).includes('when necessary')));
  });

  it("passes the linter's own concrete CLAUDE.md at full score", () => {
    const result = rule.check(parseRepo(path.join(__dirname, '..')));
    assert.equal(result.passed, true, `expected self-pass, got: ${result.message}`);
    assert.equal(result.score, 5);
  });
});
