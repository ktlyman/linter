'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');

function makeContext(claudeMdContent, extras = {}) {
  const repoPath = extras.repoPath || '/tmp/test-repo';
  return {
    repoPath,
    claudeMd: claudeMdContent
      ? {
          path: path.join(repoPath, 'CLAUDE.md'),
          relativePath: 'CLAUDE.md',
          content: claudeMdContent,
          lines: claudeMdContent.split('\n'),
          lineCount: claudeMdContent.split('\n').length,
        }
      : null,
    readmeMd: extras.readmeMd || null,
    claudeDir: extras.claudeDir || null,
    ruleFiles: extras.ruleFiles || [],
    subprojects: extras.subprojects || [],
  };
}

// ─── link-path-validation ───

describe('link-path-validation', () => {
  const rule = require('../lib/rules/link-path-validation');

  it('passes when paths exist', () => {
    // Use the actual project dir where lib/ and index.js exist
    const repoPath = path.resolve(__dirname, '..');
    const content = '# CLAUDE.md\n- Source is in `lib/parser.js`\n- Entry is `index.js`';
    const ctx = makeContext(content, { repoPath });
    const result = rule.check(ctx);
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('flags broken paths', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '');
    const content = '# CLAUDE.md\n- Check `src/nonexistent.js`';
    const ctx = makeContext(content, { repoPath: tmpDir });
    const result = rule.check(ctx);
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => d.includes('nonexistent')));
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('flags paths that escape the repository root', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '');
    const content = '# CLAUDE.md\n- Do not inspect `../package.json`';
    const ctx = makeContext(content, { repoPath: tmpDir });
    const result = rule.check(ctx);
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => d.includes('escapes repository root')));
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('skips command patterns', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '');
    const content = '# CLAUDE.md\n- Run `npm test`\n- Use `git status`';
    const ctx = makeContext(content, { repoPath: tmpDir });
    const result = rule.check(ctx);
    // npm test and git status are commands, not paths
    assert.equal(result.passed, true);
    fs.rmSync(tmpDir, { recursive: true });
  });
});

// ─── section-ordering ───

describe('section-ordering', () => {
  const rule = require('../lib/rules/section-ordering');

  it('passes when sections are in canonical order', () => {
    const content = [
      '# CLAUDE.md',
      '## Commands',
      '- stuff',
      '## Architecture',
      '- stuff',
      '## Code Standards',
      '- stuff',
      '## Security',
      '- stuff',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('flags sections out of order', () => {
    const content = [
      '# CLAUDE.md',
      '## Security',
      '- stuff',
      '## Commands',
      '- stuff',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => d.includes('should appear before')));
  });

  it('passes with only one recognized section', () => {
    const content = '# CLAUDE.md\n## Commands\n- stuff';
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('does not confuse Testing with test commands', () => {
    const content = [
      '# CLAUDE.md',
      '## Commands',
      '- stuff',
      '## Security',
      '- stuff',
      '## Testing',
      '- stuff',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });
});

// ─── readability ───

describe('readability', () => {
  const rule = require('../lib/rules/readability');

  it('passes for clean content', () => {
    const content = '# CLAUDE.md\n## Commands\n- Short bullet\n- Another one';
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('flags overly long bullets', () => {
    const longBullet = '- ' + 'x'.repeat(250);
    const content = `# CLAUDE.md\n${longBullet}`;
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => d.includes('chars')));
  });

  it('flags deeply nested bullets', () => {
    const content = '# CLAUDE.md\n- L1\n  - L2\n    - L3\n      - L4\n        - L5';
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => d.includes('nested')));
  });

  it('flags walls of text', () => {
    const lines = ['# CLAUDE.md'];
    for (let i = 0; i < 35; i++) {
      lines.push(`Line ${i} of content without any heading`);
    }
    const result = rule.check(makeContext(lines.join('\n')));
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => d.includes('without a heading')));
  });
});

// ─── cross-file-consistency ───

describe('cross-file-consistency', () => {
  const rule = require('../lib/rules/cross-file-consistency');

  it('passes when no rule files exist', () => {
    const ctx = makeContext('# CLAUDE.md', { ruleFiles: [] });
    const result = rule.check(ctx);
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('passes when rule files have no frontmatter', () => {
    const ctx = makeContext('# CLAUDE.md', {
      ruleFiles: [{ relativePath: '.claude/rules/auth.md', frontmatter: null }],
    });
    const result = rule.check(ctx);
    assert.equal(result.passed, true);
  });

  it('flags globs referencing non-existent dirs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '');
    const ctx = makeContext('# CLAUDE.md', {
      repoPath: tmpDir,
      ruleFiles: [
        {
          relativePath: '.claude/rules/auth.md',
          frontmatter: { globs: 'src/auth/**' },
        },
      ],
    });
    const result = rule.check(ctx);
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => d.includes('non-existent')));
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('flags frontmatter globs that escape the repository root', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '');
    const ctx = makeContext('# CLAUDE.md', {
      repoPath: tmpDir,
      ruleFiles: [
        {
          relativePath: '.claude/rules/auth.md',
          frontmatter: { globs: '../secrets/**' },
        },
      ],
    });
    const result = rule.check(ctx);
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => d.includes('escapes repository root')));
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('passes when glob dirs exist', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    fs.mkdirSync(path.join(tmpDir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '');
    const ctx = makeContext('# CLAUDE.md', {
      repoPath: tmpDir,
      ruleFiles: [
        {
          relativePath: '.claude/rules/auth.md',
          frontmatter: { globs: 'src/auth/**' },
        },
      ],
    });
    const result = rule.check(ctx);
    assert.equal(result.passed, true);
    fs.rmSync(tmpDir, { recursive: true });
  });
});
