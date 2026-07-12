'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseRepo } = require('../lib/parser');

const rule = require('../lib/rules/instruction-contradictions');

function makeTmpDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-lint-contradictions-'));
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(dir, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
  return dir;
}

describe('instruction-contradictions', () => {
  it('exports the standard rule interface', () => {
    assert.equal(rule.name, 'instruction-contradictions');
    assert.equal(rule.severity, 'error');
    assert.equal(rule.category, 'consistency');
    assert.equal(rule.maxPoints, 10);
    assert.equal(typeof rule.check, 'function');
  });

  it('flags a directive that contradicts a prohibition on another surface', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- You MUST NOT run `git push --force`\n',
      '.claude/rules/deploy.md': '# Deploy\n\n- Run `git push --force` to update the deploy branch\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
    assert.equal(result.score, 5);
    const finding = result.details[0];
    assert.equal(finding.file, '.claude/rules/deploy.md');
    assert.equal(finding.line, 3);
    assert.ok(finding.message.includes('conflicts with prohibition in CLAUDE.md:3'));
  });

  it('flags a blanket prohibition contradicted by a more specific directive', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- Never run `git rebase`\n- Run `git rebase --interactive` to squash before merging\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
    assert.ok(result.details[0].message.includes('conflicts with prohibition in CLAUDE.md:3'));
  });

  it('does not flag a directive when the prohibition is scoped to a narrow case', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- Never `git push` directly to the release branch; open a PR instead\n- Run `git push` once your branch has been reviewed\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 10);
  });

  it('does not double-penalize a script command that starts with a package manager', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- Do not run `npm test` in the sandbox container\n- Run `npm test` before every commit\n',
    });
    const result = rule.check(parseRepo(dir));
    // "in the sandbox container" scopes the prohibition, so this is not a
    // contradiction at all — and it must never be counted twice.
    assert.equal(result.passed, true);
    assert.ok(result.details.length <= 1);
  });

  it('does not flag a same-line alternative in a prohibition', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- Never run `git push --force`; instead run `git push --force-with-lease`\n- Run `git push --force-with-lease` when the remote diverges\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 10);
  });

  it('does not flag a directive for a safer variant of a flagged command', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- You MUST NOT run `git push --force`\n- Run `git push` after every commit\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
  });

  it('flags a package-manager directive that contradicts an exclusive mandate', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- Python = uv for all dependency management\n',
      '.claude/rules/setup.md': '# Setup\n\n- Run `pip install -r requirements.txt` first\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
    const finding = result.details[0];
    assert.equal(finding.file, '.claude/rules/setup.md');
    assert.ok(finding.message.includes('conflicts with prohibition in CLAUDE.md:3'));
  });

  it('flags a directive for a manager banned with use-X-not-Y phrasing', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- Use pnpm, not npm, for all package operations\n- Run `npm install` if the lockfile is stale\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
    assert.ok(result.details[0].message.includes('conflicts with prohibition in CLAUDE.md:3'));
  });

  it('does not flag mere co-mention of package managers', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- This project uses npm; yarn users should convert the lockfile\n- Run `npm install` after cloning\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 10);
  });

  it('ignores directives inside fenced code blocks', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- You MUST NOT run `git push --force`\n\nExample of what a bad session looks like:\n\n```bash\n# run `git push --force` here\ngit push --force\n```\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
  });

  it('ignores prohibitions inside fenced code blocks', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n```text\nnever run `npm test`\n```\n\n- Run `npm test` before committing\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
  });

  it('does not treat backticked file paths as commands', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- You MUST NOT edit `lib/generated.js` by hand\n- Use `lib/generated.js` as the import target in new modules\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
  });

  it('returns structured details with file, line, message, and excerpt', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- Never run `rm -rf node_modules` to fix builds\n- Run `rm -rf node_modules` when dependencies break\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
    const finding = result.details[0];
    assert.equal(finding.file, 'CLAUDE.md');
    assert.equal(finding.line, 4);
    assert.equal(typeof finding.message, 'string');
    assert.ok(finding.excerpt.includes('rm -rf node_modules'));
  });

  it('passes on a repo with no contradictions', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Rules\n\n- Run `node --test test/*.test.js` before committing\n- You MUST NOT run `git commit --no-verify`\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 10);
  });
});
