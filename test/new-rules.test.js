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

  it('flags broken paths with structured details', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '');
    const content = '# CLAUDE.md\n- Check `src/nonexistent.js`';
    const ctx = makeContext(content, { repoPath: tmpDir });
    const result = rule.check(ctx);
    assert.equal(result.passed, false);
    const broken = result.details.find((d) => d.excerpt && d.excerpt.includes('nonexistent'));
    assert.ok(broken);
    assert.equal(broken.file, 'CLAUDE.md');
    assert.equal(broken.line, 2);
    assert.ok(broken.message.includes('Path not found'));
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('flags paths that escape the repository root', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '');
    const content = '# CLAUDE.md\n- Do not inspect `../package.json`';
    const ctx = makeContext(content, { repoPath: tmpDir });
    const result = rule.check(ctx);
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => d.message.includes('escapes repository root')));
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

  it('does not flag backticked dotted identifiers as paths', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '');
    const content = [
      '# CLAUDE.md',
      '- Set `user.email` in git config',
      '- The client talks to `api.github.com`',
      '- Install `socket.io` for realtime',
      '- This Mac is `kevins-macbook-pro-2026.tailf04a8.ts.net`',
      '- MagicDNS suffix is `tailf04a8.ts.net`',
      '- Set the key `remote.origin.url` by hand',
      '- Uses the scoped package `@org/name`',
    ].join('\n');
    const ctx = makeContext(content, { repoPath: tmpDir });
    const result = rule.check(ctx);
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('still flags missing slash-less filenames with real extensions', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '');
    const content = '# CLAUDE.md\n- Config lives in `missing-config.json`';
    const ctx = makeContext(content, { repoPath: tmpDir });
    const result = rule.check(ctx);
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => d.excerpt === 'missing-config.json'));
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('still validates existing slash-less filenames', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '');
    fs.writeFileSync(path.join(tmpDir, 'setup.sh'), '');
    const content = '# CLAUDE.md\n- Bootstrap with `setup.sh`';
    const ctx = makeContext(content, { repoPath: tmpDir });
    const result = rule.check(ctx);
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

  it('flags sections out of order with structured details', () => {
    const content = [
      '# CLAUDE.md',
      '## Security',
      '- stuff',
      '## Commands',
      '- stuff',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, false);
    const issue = result.details.find((d) => d.message.includes('should appear before'));
    assert.ok(issue);
    assert.equal(issue.file, 'CLAUDE.md');
    assert.equal(issue.line, 4);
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

  it('ignores bash comments inside fenced code blocks', () => {
    const content = [
      '# CLAUDE.md',
      '## Testing',
      '```bash',
      '# build first',
      'npm run build && npm test',
      '```',
    ].join('\n');
    const result = rule.check(makeContext(content));
    // "# build first" must not be parsed as a Validation Commands heading
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('ignores markdown headings inside fenced examples', () => {
    const content = [
      '# CLAUDE.md',
      '## Commands',
      '- stuff',
      '## Security',
      '```markdown',
      '## Commands',
      '```',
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

  it('flags overly long bullets with structured details', () => {
    const longBullet = '- ' + 'x'.repeat(250);
    const content = `# CLAUDE.md\n${longBullet}`;
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, false);
    const issue = result.details.find((d) => d.message.includes('chars'));
    assert.ok(issue);
    assert.equal(issue.file, 'CLAUDE.md');
    assert.equal(issue.line, 2);
  });

  it('flags deeply nested bullets', () => {
    const content = '# CLAUDE.md\n- L1\n  - L2\n    - L3\n      - L4\n        - L5';
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => d.message.includes('nested')));
  });

  it('flags walls of text', () => {
    const lines = ['# CLAUDE.md'];
    for (let i = 0; i < 35; i++) {
      lines.push(`Line ${i} of content without any heading`);
    }
    const result = rule.check(makeContext(lines.join('\n')));
    assert.equal(result.passed, false);
    assert.ok(result.details.some((d) => d.message.includes('without a heading')));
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

  it('flags globs referencing non-existent dirs, attributed to the rule file', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '');
    const ctx = makeContext('# CLAUDE.md', {
      repoPath: tmpDir,
      ruleFiles: [
        {
          relativePath: '.claude/rules/auth.md',
          content: '---\nglobs: src/auth/**\n---\n# Auth rules',
          frontmatter: { globs: 'src/auth/**' },
        },
      ],
    });
    const result = rule.check(ctx);
    assert.equal(result.passed, false);
    const issue = result.details.find((d) => d.message.includes('non-existent'));
    assert.ok(issue);
    assert.equal(issue.file, '.claude/rules/auth.md');
    assert.equal(issue.line, 2);
    assert.equal(issue.excerpt, 'src/auth');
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
    const issue = result.details.find((d) => d.message.includes('escapes repository root'));
    assert.ok(issue);
    assert.equal(issue.file, '.claude/rules/auth.md');
    // No content provided, so no line anchor is available
    assert.equal(issue.line, null);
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

describe('link-path-validation template and convention references', () => {
  const rule = require('../lib/rules/link-path-validation');
  const { parseRepo } = require('../lib/parser');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');

  function mk(files) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-lint-lpv-'));
    for (const [name, content] of Object.entries(files)) {
      const p = path.join(dir, name);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, content);
    }
    return dir;
  }

  it('skips template placeholder references', () => {
    const dir = mk({
      'CLAUDE.md': '# R\n- Every DoD is a script under `eval/acceptance/<pkg>.sh`\n- Docs live at `docs/{name}.md`\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
  });

  it('accepts a bare filename that exists anywhere in the repo (convention reference)', () => {
    const dir = mk({
      'CLAUDE.md': '# R\n- Write the argument in the package\'s `NOTES.md`\n',
      'eval/NOTES.md': '# notes\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
  });

  it('still flags a bare filename that exists nowhere', () => {
    const dir = mk({
      'CLAUDE.md': '# R\n- See `TOTALLY-MISSING-FILE.md` for details\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
  });
});
