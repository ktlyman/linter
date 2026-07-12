'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseRepo } = require('../lib/parser');
const rule = require('../lib/rules/repo-grounding');

function makeTmpDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-grounding-'));
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(dir, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
  return dir;
}

function detailText(d) {
  if (typeof d === 'string') return d;
  return [d.file, d.message, d.excerpt].filter(Boolean).join(' ');
}

describe('repo-grounding', () => {
  it('passes when instructions reference the repo package manager', () => {
    const dir = makeTmpDir({
      'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node --test', build: 'tsc' } }),
      'CLAUDE.md': '# Project\n\n- Run `npm test` before committing\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('docks when the repo has a clear toolchain the instructions never mention', () => {
    const dir = makeTmpDir({
      'Makefile': 'build:\n\tcc main.c\n',
      'Dockerfile': 'FROM alpine\nRUN echo hi\n',
      'CLAUDE.md': '# Project\n\n- Be careful and thoughtful when editing files\n- Keep changes small\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
    assert.ok(result.score < 5);
    assert.ok(result.details.some((d) => detailText(d).includes('Make')));
    assert.ok(result.details.some((d) => detailText(d).includes('Docker')));
  });

  it('passes a Make/Docker repo whose instructions do reference make and docker', () => {
    const dir = makeTmpDir({
      'Makefile': 'build:\n\tcc main.c\n',
      'Dockerfile': 'FROM alpine\n',
      'CLAUDE.md': '# Project\n\n- Build the image with `docker build .`\n- Run `make build` to compile\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('waives machine-scope instruction files', () => {
    const dir = makeTmpDir({
      'Makefile': 'build:\n\tcc main.c\n',
      'CLAUDE.md': '# Machine contract\n\n- Be careful\n',
    });
    const result = rule.check(parseRepo(dir, { scope: 'machine' }));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('passes a docs-only repo with no detectable toolchain', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Docs\n\n- Write clearly\n- Keep the tone friendly\n',
      'README.md': '# A documentation project\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('passes a Python repo whose instructions reference pytest', () => {
    const dir = makeTmpDir({
      'pyproject.toml': '[project]\nname = "x"\n',
      'CLAUDE.md': '# Project\n\n- Run `pytest` to validate changes\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('does not match "node" inside an unrelated word', () => {
    const dir = makeTmpDir({
      'package.json': JSON.stringify({ name: 'x' }),
      'CLAUDE.md': '# Project\n\n- The anode and cathode must be labeled\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
  });

  it('passes when a Node repo also has CI but only npm is referenced', () => {
    const dir = makeTmpDir({
      'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node --test' } }),
      '.github/workflows/ci.yml': 'name: CI\non: push\n',
      'CLAUDE.md': '# Project\n\n- Run `npm test`\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('waives gracefully when there is no instruction file', () => {
    const dir = makeTmpDir({
      'package.json': JSON.stringify({ name: 'x' }),
    });
    const context = parseRepo(dir);
    context.claudeMd = null;
    const result = rule.check(context);
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('gives full score when the only signal is a workflows dir (weak signal)', () => {
    // Regression (verified against a real manifest-less repo: a Node project
    // driven by `node build.mjs` with no package.json scored 5/5 after this
    // fix). An incidental .github/workflows dir must never trigger the dock
    // on its own, even when the instructions never mention CI.
    const dir = makeTmpDir({
      '.github/workflows/deploy.yml': 'name: Deploy\non: push\n',
      'build.mjs': 'console.log("build");\n',
      'CLAUDE.md': '# Project\n\n- Bundle the client before shipping\n- Keep assets small\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('still docks when a strong signal accompanies the weak workflows signal', () => {
    const dir = makeTmpDir({
      'Makefile': 'build:\n\tcc main.c\n',
      '.github/workflows/ci.yml': 'name: CI\non: push\n',
      'CLAUDE.md': '# Project\n\n- Keep changes small and focused\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, false);
    assert.ok(result.score < 5);
    assert.ok(result.details.some((d) => detailText(d).includes('Make')));
  });

  it('accepts the tool from a package.json script value as grounding', () => {
    const dir = makeTmpDir({
      'package.json': JSON.stringify({ name: 'x', scripts: { test: 'vitest run' } }),
      'CLAUDE.md': '# Project\n\n- Run vitest before committing\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('accepts a devDependency name as grounding', () => {
    const dir = makeTmpDir({
      'package.json': JSON.stringify({
        name: 'x',
        scripts: { start: 'serve dist' },
        devDependencies: { esbuild: '^0.20.0' },
      }),
      'CLAUDE.md': '# Project\n\n- Bundle with esbuild before publishing\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('recognizes gofumpt, golangci-lint, and go generate as Go grounding', () => {
    const dir = makeTmpDir({
      'go.mod': 'module example.com/x\n',
      'CLAUDE.md': '# Project\n\n- Format with gofumpt\n- Lint with golangci-lint\n- Run go generate before building\n',
    });
    const result = rule.check(parseRepo(dir));
    assert.equal(result.passed, true);
    assert.equal(result.score, 5);
  });

  it('matches the capitalized language name Go, but not lowercase prose "go"', () => {
    const grounded = makeTmpDir({
      'go.mod': 'module example.com/x\n',
      'CLAUDE.md': '# Project\n\nThis service is written in Go.\n\n- Keep handlers small\n',
    });
    const groundedResult = rule.check(parseRepo(grounded));
    assert.equal(groundedResult.passed, true);
    assert.equal(groundedResult.score, 5);

    const ungrounded = makeTmpDir({
      'go.mod': 'module example.com/x\n',
      'CLAUDE.md': '# Project\n\n- always go over the checklist before merging\n',
    });
    const ungroundedResult = rule.check(parseRepo(ungrounded));
    assert.equal(ungroundedResult.passed, false);
    assert.ok(ungroundedResult.score < 5);
  });

  it('scores the linter\'s own CLAUDE.md a full 5', () => {
    const result = rule.check(parseRepo(path.resolve(__dirname, '..')));
    assert.equal(result.passed, true, result.message);
    assert.equal(result.score, 5);
  });
});
