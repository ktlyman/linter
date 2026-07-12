'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { parseRepo, extractBullets, parseRuleFile, getCodeBlockLines } = require('../lib/parser');

function makeTmpDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lint-test-'));
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(dir, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
  return dir;
}

describe('parseRepo', () => {
  it('returns null claudeMd when no CLAUDE.md exists', () => {
    const dir = makeTmpDir({});
    const ctx = parseRepo(dir);
    assert.equal(ctx.claudeMd, null);
  });

  it('parses CLAUDE.md correctly', () => {
    const dir = makeTmpDir({ 'CLAUDE.md': '# Hello\n\nWorld\n' });
    const ctx = parseRepo(dir);
    assert.ok(ctx.claudeMd);
    assert.equal(ctx.claudeMd.lineCount, 4);
    assert.equal(ctx.claudeMd.relativePath, 'CLAUDE.md');
  });

  it('parses README.md', () => {
    const dir = makeTmpDir({ 'CLAUDE.md': '# C', 'README.md': '# R\nLine 2\n' });
    const ctx = parseRepo(dir);
    assert.ok(ctx.readmeMd);
    assert.equal(ctx.readmeMd.lineCount, 3);
  });

  it('discovers rule files in .claude/rules/', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# C',
      '.claude/rules/auth.md': '---\npaths: src/auth\n---\nAuth rules',
    });
    const ctx = parseRepo(dir);
    assert.equal(ctx.ruleFiles.length, 1);
    assert.equal(ctx.ruleFiles[0].name, 'auth');
    assert.ok(ctx.ruleFiles[0].frontmatter);
    assert.equal(ctx.ruleFiles[0].frontmatter.paths, 'src/auth');
  });

  it('supports recursive mode for monorepo', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Root',
      'packages/foo/CLAUDE.md': '# Foo',
    });
    const ctx = parseRepo(dir, { recursive: true });
    assert.ok(ctx.subprojects.length > 0 || ctx.claudeMd);
  });

  it('detects .cursorrules as agent file', () => {
    const dir = makeTmpDir({ '.cursorrules': '# Cursor Rules\n- Use TypeScript\n' });
    const ctx = parseRepo(dir, { format: 'auto' });
    assert.ok(ctx.claudeMd);
    assert.equal(ctx.detectedFormat, 'cursorrules');
    assert.ok(ctx.agentFiles.length >= 1);
  });

  it('detects AGENTS.md as agent file', () => {
    const dir = makeTmpDir({ 'AGENTS.md': '# Agents\n- You MUST run tests\n' });
    const ctx = parseRepo(dir, { format: 'auto' });
    assert.ok(ctx.claudeMd);
    assert.equal(ctx.detectedFormat, 'agents');
    assert.equal(ctx.claudeMd.relativePath, 'AGENTS.md');
  });

  it('detects .github/copilot-instructions.md', () => {
    const dir = makeTmpDir({ '.github/copilot-instructions.md': '# Copilot\n- Rule 1\n' });
    const ctx = parseRepo(dir, { format: 'auto' });
    assert.ok(ctx.claudeMd);
    assert.equal(ctx.detectedFormat, 'copilot');
  });

  it('detects .windsurfrules', () => {
    const dir = makeTmpDir({ '.windsurfrules': '# Windsurf\n- Rule 1\n' });
    const ctx = parseRepo(dir, { format: 'auto' });
    assert.ok(ctx.claudeMd);
    assert.equal(ctx.detectedFormat, 'windsurf');
  });

  it('prefers CLAUDE.md over other formats in auto mode', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Claude\n',
      'AGENTS.md': '# Agents\n',
      '.cursorrules': '# Cursor\n',
    });
    const ctx = parseRepo(dir, { format: 'auto' });
    assert.equal(ctx.detectedFormat, 'claude');
    assert.equal(ctx.agentFiles.length, 3);
  });

  it('respects explicit format selection', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Claude\n',
      '.cursorrules': '# Cursor\n',
    });
    const ctx = parseRepo(dir, { format: 'cursorrules' });
    assert.equal(ctx.detectedFormat, 'cursorrules');
    assert.ok(ctx.claudeMd.relativePath === '.cursorrules');
  });

  it('respects explicit AGENTS.md format selection', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Claude\n',
      'AGENTS.md': '# Agents\n',
    });
    const ctx = parseRepo(dir, { format: 'agents' });
    assert.equal(ctx.detectedFormat, 'agents');
    assert.equal(ctx.claudeMd.relativePath, 'AGENTS.md');
  });

  it('returns null claudeMd when no agent files exist', () => {
    const dir = makeTmpDir({ 'README.md': '# Project\n' });
    const ctx = parseRepo(dir, { format: 'auto' });
    assert.equal(ctx.claudeMd, null);
  });

  it('populates agentFiles with all detected formats', () => {
    const dir = makeTmpDir({
      'CLAUDE.md': '# Claude\n',
      'AGENTS.md': '# Agents\n',
      '.cursorrules': '# Cursor\n',
      '.windsurfrules': '# Windsurf\n',
    });
    const ctx = parseRepo(dir, { format: 'auto' });
    assert.equal(ctx.agentFiles.length, 4);
    const formats = ctx.agentFiles.map((f) => f.format);
    assert.ok(formats.includes('claude'));
    assert.ok(formats.includes('agents'));
    assert.ok(formats.includes('cursorrules'));
    assert.ok(formats.includes('windsurf'));
  });

  it('discovers AGENTS.md files in recursive mode', () => {
    const dir = makeTmpDir({
      'AGENTS.md': '# Root',
      'packages/foo/AGENTS.md': '# Foo',
    });
    const ctx = parseRepo(dir, { recursive: true, depth: 2, format: 'agents' });
    assert.equal(ctx.detectedFormat, 'agents');
    assert.ok(ctx.subprojects.some((sub) => sub.relativePath === path.join('packages', 'foo')));
  });

  it('builds a source graph for modern agent surfaces', () => {
    const dir = makeTmpDir({
      'AGENTS.md': '# Root',
      'packages/foo/AGENTS.md': '# Foo',
      '.github/instructions/tests.instructions.md': '---\napplyTo: tests/**\n---\nRun tests',
      '.claude/skills/review/SKILL.md': '---\nname: review\ndescription: Review code changes\n---\nSkill body',
      '.mcp.json': JSON.stringify({ mcpServers: { github: { command: 'node' } } }),
    });
    const ctx = parseRepo(dir, { format: 'agents' });
    assert.ok(ctx.sourceGraph);
    assert.ok(ctx.sources.some((source) => source.relativePath === 'packages/foo/AGENTS.md'));
    assert.ok(ctx.sources.some((source) => source.kind === 'skill' && source.relativePath === '.claude/skills/review/SKILL.md'));
    assert.ok(ctx.sourceGraph.skills.some((skill) => skill.name === 'review'));
    assert.ok(ctx.sourceGraph.mcpServers.some((server) => server.name === 'github'));
  });
});

describe('extractBullets', () => {
  it('extracts simple bullets', () => {
    const bullets = extractBullets('- First\n- Second\n');
    assert.equal(bullets.length, 2);
    assert.equal(bullets[0].text, 'First');
    assert.equal(bullets[0].lineNumber, 1);
  });

  it('handles continuation lines', () => {
    const bullets = extractBullets('- Start of bullet\n  continuation line\n- Next\n');
    assert.equal(bullets.length, 2);
    assert.ok(bullets[0].text.includes('continuation'));
  });

  it('supports *, +, and - bullet markers', () => {
    const bullets = extractBullets('- Dash\n* Star\n+ Plus\n');
    assert.equal(bullets.length, 3);
  });

  it('skips bullets inside code blocks', () => {
    const content = '- Real bullet\n```\n- Code bullet\n```\n- Another real\n';
    const bullets = extractBullets(content);
    assert.equal(bullets.length, 2);
    assert.equal(bullets[0].text, 'Real bullet');
    assert.equal(bullets[1].text, 'Another real');
  });
});

describe('parseRuleFile', () => {
  it('parses frontmatter', () => {
    const result = parseRuleFile('---\npaths: src/\nglobs: *.ts\n---\nBody content');
    assert.ok(result.frontmatter);
    assert.equal(result.frontmatter.paths, 'src/');
    assert.equal(result.frontmatter.globs, '*.ts');
    assert.equal(result.body, 'Body content');
  });

  it('handles files without frontmatter', () => {
    const result = parseRuleFile('Just regular content');
    assert.equal(result.frontmatter, null);
    assert.equal(result.body, 'Just regular content');
  });
});

describe('getCodeBlockLines', () => {
  it('identifies code block line indices', () => {
    const content = 'line 0\n```\ncode line\n```\nline 4\n';
    const codeLines = getCodeBlockLines(content);
    assert.ok(codeLines.has(1));
    assert.ok(codeLines.has(2));
    assert.ok(codeLines.has(3));
    assert.ok(!codeLines.has(0));
    assert.ok(!codeLines.has(4));
  });
});
