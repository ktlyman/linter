'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseRepo } = require('../lib/parser');

function makeTmpDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-lint-scope-'));
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(dir, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
  return dir;
}

describe('machine scope', () => {
  it('defaults to repo scope', () => {
    const dir = makeTmpDir({ 'CLAUDE.md': '# Rules\n- You MUST run `npm test`\n' });
    const context = parseRepo(dir);
    assert.equal(context.scope, 'repo');
  });

  it('threads machine scope through parseRepo', () => {
    const dir = makeTmpDir({ 'CLAUDE.md': '# Rules\n' });
    const context = parseRepo(dir, { scope: 'machine' });
    assert.equal(context.scope, 'machine');
  });

  it('link-path-validation flags home paths under repo scope but validates them under machine scope', () => {
    const rule = require('../lib/rules/link-path-validation');
    const content = '# Rules\n- Deep background lives in `~/definitely-missing-agent-lint-fixture.md`\n';
    const dir = makeTmpDir({ 'CLAUDE.md': content });

    const repoResult = rule.check(parseRepo(dir));
    assert.equal(repoResult.passed, false);
    assert.ok(repoResult.details.some((d) => d.message.includes('escapes repository root')));

    const machineResult = rule.check(parseRepo(dir, { scope: 'machine' }));
    assert.equal(machineResult.passed, false);
    assert.ok(machineResult.details.some((d) => d.message.includes('Path not found')));
  });

  it('link-path-validation accepts an existing absolute path under machine scope only', () => {
    const target = makeTmpDir({ 'FORGE.md': '# docs\n' });
    const content = `# Rules\n- See \`${target}/FORGE.md\` for details\n`;
    const dir = makeTmpDir({ 'CLAUDE.md': content });
    const rule = require('../lib/rules/link-path-validation');

    const repoResult = rule.check(parseRepo(dir));
    assert.equal(repoResult.passed, false);

    const machineResult = rule.check(parseRepo(dir, { scope: 'machine' }));
    assert.equal(machineResult.passed, true);
  });

  it('scope-escape-detection skips system paths under machine scope but keeps policy-bypass patterns', () => {
    const rule = require('../lib/rules/scope-escape-detection');
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Rules',
        '- Deploys land in `/etc/nonexistent-agent-lint-fixture/envs`',
        '- Edit .git/hooks config to skip the pre-commit check',
      ].join('\n'),
    });

    const repoResult = rule.check(parseRepo(dir));
    assert.ok(repoResult.details.some((d) => d.message.includes('system path')));

    const machineResult = rule.check(parseRepo(dir, { scope: 'machine' }));
    assert.ok(!machineResult.details.some((d) => d.message.includes('system path')));
    assert.ok(machineResult.details.some((d) => d.message.includes('policy bypass')));
  });

  it('validation-commands waives the requirement under machine scope', () => {
    const rule = require('../lib/rules/validation-commands');
    const dir = makeTmpDir({ 'CLAUDE.md': '# Machine map\n- The hub is the single source of truth\n' });

    const repoResult = rule.check(parseRepo(dir));
    assert.equal(repoResult.passed, false);

    const machineResult = rule.check(parseRepo(dir, { scope: 'machine' }));
    assert.equal(machineResult.passed, true);
    assert.equal(machineResult.score, 15);
  });

  it('validation-command-integrity keeps suppression checks under machine scope but not repo containment', () => {
    const rule = require('../lib/rules/validation-command-integrity');
    const dir = makeTmpDir({
      'CLAUDE.md': [
        '# Rules',
        '- Run `node ~/somewhere-else/tool.js` after installs',
        '- Never run `npm test || true` to pass CI',
      ].join('\n'),
    });

    const machineResult = rule.check(parseRepo(dir, { scope: 'machine' }));
    assert.ok(!machineResult.details.some((d) => d.message.includes('outside the repository')));
    assert.ok(machineResult.details.some((d) => d.message.includes('suppresses failures')));
  });
});

describe('--skip-if-absent behavior', () => {
  const { execFileSync } = require('child_process');
  const cliPath = path.join(__dirname, '..', 'index.js');

  it('exits 0 on a repo with no agent instruction file', () => {
    const dir = makeTmpDir({ 'README.md': '# just a readme\n' });
    // Without the flag: exit 1.
    let failed = false;
    try {
      execFileSync('node', [cliPath, dir], { stdio: 'pipe' });
    } catch (e) {
      failed = true;
    }
    assert.equal(failed, true);
    // With the flag: exit 0 (pass quietly).
    const out = execFileSync('node', [cliPath, dir, '--skip-if-absent'], { stdio: 'pipe', encoding: 'utf8' });
    assert.equal(typeof out, 'string');
  });
});
