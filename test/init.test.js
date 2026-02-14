'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { generateScaffold, detectProject, initProject } = require('../lib/init');

function makeTmpDir(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lint-init-'));
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(dir, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
  return dir;
}

describe('detectProject', () => {
  it('detects Node.js projects', () => {
    const dir = makeTmpDir({
      'package.json': JSON.stringify({ name: 'my-app', scripts: { test: 'jest', lint: 'eslint .' } }),
    });
    const detected = detectProject(dir);
    assert.equal(detected.name, 'my-app');
    assert.ok(detected.commands.some((c) => c.command.includes('npm test')));
  });

  it('detects Rust projects', () => {
    const dir = makeTmpDir({ 'Cargo.toml': '[package]\nname = "my-crate"' });
    const detected = detectProject(dir);
    assert.equal(detected.language, 'rust');
    assert.ok(detected.commands.some((c) => c.command.includes('cargo')));
  });

  it('detects Python projects', () => {
    const dir = makeTmpDir({ 'requirements.txt': 'flask\n' });
    const detected = detectProject(dir);
    assert.equal(detected.language, 'python');
  });

  it('detects Go projects', () => {
    const dir = makeTmpDir({ 'go.mod': 'module example.com/foo' });
    const detected = detectProject(dir);
    assert.equal(detected.language, 'go');
  });
});

describe('generateScaffold', () => {
  it('generates valid markdown with required sections', () => {
    const dir = makeTmpDir({ 'package.json': JSON.stringify({ name: 'test', scripts: { test: 'jest' } }) });
    const content = generateScaffold(dir);
    assert.ok(content.includes('## Validation Commands'));
    assert.ok(content.includes('## Security'));
    assert.ok(content.includes('MUST'));
  });
});

describe('initProject', () => {
  it('creates CLAUDE.md when it does not exist', () => {
    const dir = makeTmpDir({});
    const result = initProject(dir);
    assert.ok(result.created);
    assert.ok(fs.existsSync(path.join(dir, 'CLAUDE.md')));
  });

  it('refuses to overwrite existing CLAUDE.md', () => {
    const dir = makeTmpDir({ 'CLAUDE.md': '# Existing' });
    const result = initProject(dir);
    assert.ok(!result.created);
    assert.ok(result.message.includes('already exists'));
  });
});
