'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { generateScaffold, detectProject, initProject, generateCITemplate, getCITemplateFilename } = require('../lib/init');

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

describe('generateCITemplate', () => {
  it('generates GitHub Actions YAML', () => {
    const template = generateCITemplate('github');
    assert.ok(template);
    assert.ok(template.includes('runs-on: ubuntu-latest'));
    assert.ok(template.includes('claude-md-lint'));
    assert.ok(template.includes('security-events: write'));
    assert.ok(template.includes('AGENTS.md'));
    assert.ok(template.includes('npx claude-md-lint'));
    assert.ok(template.includes('--preset core --fail-under 90'));
  });

  it('generates GitLab CI YAML', () => {
    const template = generateCITemplate('gitlab');
    assert.ok(template);
    assert.ok(template.includes('image: node:20-slim'));
    assert.ok(template.includes('npx claude-md-lint'));
    assert.ok(template.includes('--preset core --fail-under 90'));
    assert.ok(template.includes('.github/instructions/**/*'));
  });

  it('generates Bitbucket Pipelines YAML', () => {
    const template = generateCITemplate('bitbucket');
    assert.ok(template);
    assert.ok(template.includes('pipelines:'));
    assert.ok(template.includes('npx claude-md-lint'));
    assert.ok(template.includes('--preset core --fail-under 90'));
    assert.ok(template.includes('"AGENTS.md"'));
  });

  it('generates CircleCI YAML', () => {
    const template = generateCITemplate('circle');
    assert.ok(template);
    assert.ok(template.includes('version: 2.1'));
    assert.ok(template.includes('npx claude-md-lint'));
    assert.ok(template.includes('--preset core --fail-under 90'));
  });

  it('returns null for unknown provider', () => {
    const template = generateCITemplate('jenkins');
    assert.equal(template, null);
  });
});

describe('getCITemplateFilename', () => {
  it('returns correct paths for all providers', () => {
    assert.equal(getCITemplateFilename('github'), '.github/workflows/claude-md-lint.yml');
    assert.equal(getCITemplateFilename('gitlab'), '.gitlab-ci.yml');
    assert.equal(getCITemplateFilename('bitbucket'), 'bitbucket-pipelines.yml');
    assert.equal(getCITemplateFilename('circle'), '.circleci/config.yml');
  });

  it('returns null for unknown provider', () => {
    assert.equal(getCITemplateFilename('unknown'), null);
  });
});
