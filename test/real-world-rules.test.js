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

// ─── common-tasks ───

describe('common-tasks', () => {
  const rule = require('../lib/rules/common-tasks');

  it('passes with Common Tasks heading and numbered steps', () => {
    const content = [
      '# CLAUDE.md',
      '## Common Tasks',
      '',
      '1. Open `src/config.js`',
      '2. Update the value',
      '3. Run `npm test`',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('passes with How to heading and file references', () => {
    const content = [
      '# CLAUDE.md',
      '## How to Add a New Feature',
      '',
      '- Read `lib/api.js` first',
      '- Edit `lib/routes.js` to add the route',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('passes with task routing table', () => {
    const content = [
      '# CLAUDE.md',
      '',
      '| Task | Read first | Edit |',
      '|------|-----------|------|',
      '| Add feature | docs/ | src/ |',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('passes with .claude/skills/ directory', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    const skillsDir = path.join(tmpDir, '.claude', 'skills');
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '# CLAUDE.md\n');
    const content = '# CLAUDE.md\n- Some content';
    const result = rule.check(makeContext(content, { repoPath: tmpDir }));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('gives partial score for heading without task content', () => {
    const content = [
      '# CLAUDE.md',
      '## Common Tasks',
      '',
      'This section is empty.',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 3);
  });

  it('fails with no task content', () => {
    const content = '# CLAUDE.md\n\n- MUST run tests\n';
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, false);
    assert.equal(result.score, 0);
  });

  it('handles null claudeMd', () => {
    const result = rule.check(makeContext(null));
    assert.equal(result.passed, false);
    assert.equal(result.score, 0);
  });
});

// ─── error-handling-guidance ───

describe('error-handling-guidance', () => {
  const rule = require('../lib/rules/error-handling-guidance');

  it('passes with Error Handling section', () => {
    const content = [
      '# CLAUDE.md',
      '## Error Handling',
      '',
      '- MUST handle missing files gracefully',
      '- MUST NOT crash on malformed input',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('gives partial score with inline error patterns but no heading', () => {
    const content = [
      '# Project',
      '',
      '- Cache writes are non-fatal',
      '- MUST NOT use silent catch blocks',
      '- Retry with exponential backoff on failure',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 3);
  });

  it('gives minimal score with few inline matches', () => {
    const content = [
      '# Project',
      '',
      '- Use retry logic for flaky calls',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 1);
  });

  it('fails with no error handling content', () => {
    const content = '# Project\n\n- MUST run tests\n';
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, false);
    assert.equal(result.score, 0);
  });

  it('handles null claudeMd', () => {
    const result = rule.check(makeContext(null));
    assert.equal(result.passed, false);
    assert.equal(result.score, 0);
  });
});

// ─── gotchas-and-constraints ───

describe('gotchas-and-constraints', () => {
  const rule = require('../lib/rules/gotchas-and-constraints');

  it('passes with Known Constraints heading', () => {
    const content = [
      '# CLAUDE.md',
      '## Known Constraints',
      '',
      '- Path.with_suffix() breaks on dotted filenames',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('passes with Gotchas heading', () => {
    const content = [
      '# CLAUDE.md',
      '## Gotchas',
      '',
      '- batteryStatus "none" does not mean dead',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('gives partial score with inline gotcha patterns', () => {
    const content = [
      '# Project',
      '',
      '- MUST NOT use eval because it breaks sandboxing',
      '- Careful: CloudFront URLs will expire in 3.5 minutes',
      '- This API breaks when called with null',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 3);
  });

  it('passes with supplementary agent-lessons file', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-test-'));
    const claudeDir = path.join(tmpDir, '.claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(path.join(claudeDir, 'agent-lessons.md'), '# Lessons\n');
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '# CLAUDE.md\n');
    const content = '# CLAUDE.md\n- Some content';
    const result = rule.check(makeContext(content, { repoPath: tmpDir }));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('passes with gotcha-related rule file', () => {
    const content = '# CLAUDE.md\n- Some content';
    const result = rule.check(makeContext(content, {
      ruleFiles: [{ name: 'known-issues.md', relativePath: '.claude/rules/known-issues.md', content: '', lines: [], lineCount: 0 }],
    }));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('fails with no gotcha content', () => {
    const content = '# Project\n\n- MUST deploy\n';
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, false);
    assert.equal(result.score, 0);
  });

  it('handles null claudeMd', () => {
    const result = rule.check(makeContext(null));
    assert.equal(result.passed, false);
    assert.equal(result.score, 0);
  });
});

// ─── testing-guidance ───

describe('testing-guidance', () => {
  const rule = require('../lib/rules/testing-guidance');

  it('passes with Testing section containing mock guidance', () => {
    const content = [
      '# CLAUDE.md',
      '## Testing',
      '',
      '- Use mock for database calls',
      '- Fixtures live in test/fixtures/',
      '- Tests MUST be isolated from each other',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('gives partial score for Testing heading with one guidance item', () => {
    const content = [
      '# CLAUDE.md',
      '## Testing',
      '',
      '- Use mock responses for API calls',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 3);
  });

  it('gives minimal score for Testing heading with only commands', () => {
    const content = [
      '# CLAUDE.md',
      '## Testing',
      '',
      '- MUST run `npm test`',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 1);
  });

  it('passes with testing rule file', () => {
    const content = '# CLAUDE.md\n- Some content';
    const result = rule.check(makeContext(content, {
      ruleFiles: [{ name: 'testing-and-isolation.md', relativePath: '.claude/rules/testing-and-isolation.md', content: '', lines: [], lineCount: 0 }],
    }));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('detects integration test guidance', () => {
    const content = [
      '# CLAUDE.md',
      '## Testing Patterns',
      '',
      '- Unit tests go in test/unit/',
      '- Integration tests use a real database',
      '- Snapshot tests for UI components',
    ].join('\n');
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('fails with no testing content', () => {
    const content = '# Project\n\n- MUST deploy\n';
    const result = rule.check(makeContext(content));
    assert.equal(result.passed, false);
    assert.equal(result.score, 0);
  });

  it('handles null claudeMd', () => {
    const result = rule.check(makeContext(null));
    assert.equal(result.passed, false);
    assert.equal(result.score, 0);
  });
});
