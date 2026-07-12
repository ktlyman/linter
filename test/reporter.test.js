'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  formatTerminal,
  formatJSON,
  formatSARIF,
  formatMarkdown,
  formatSourcesTerminal,
  formatSourcesMarkdown,
  formatSourcesJSON,
  summarizeSourceGraph,
} = require('../lib/reporter');

function makeScorecardFixture() {
  return {
    grade: 'B',
    score: 85,
    totalPoints: 85,
    maxPoints: 100,
    results: [
      {
        name: 'test-rule',
        description: 'A test rule',
        severity: 'warning',
        maxPoints: 10,
        score: 7,
        passed: true,
        message: 'Mostly OK',
        details: [{ file: null, line: 5, message: 'Some detail', excerpt: null, text: '[line 5] Some detail' }],
        status: 'warn',
        custom: false,
      },
      {
        name: 'pass-rule',
        description: 'A passing rule',
        severity: 'info',
        maxPoints: 10,
        score: 10,
        passed: true,
        message: 'All good',
        details: [],
        status: 'pass',
        custom: false,
      },
    ],
    suggestions: [
      { rule: 'test-rule', impact: 3, severity: 'warning', suggestion: 'Fix the thing' },
    ],
    files: [
      { path: 'CLAUDE.md', lineCount: 50, type: 'root' },
    ],
  };
}

function makeSourceGraphFixture() {
  return {
    repoPath: '/tmp/repo',
    summary: {
      total: 3,
      byKind: { memory: 1, skill: 1, 'hook-config': 1 },
      byVendor: { universal: 1, claude: 2 },
    },
    sources: [
      {
        relativePath: 'AGENTS.md',
        kind: 'memory',
        vendor: 'universal',
        format: 'agents',
        scope: { type: 'repo', pathPrefix: '' },
        lineCount: 20,
        content: 'raw instruction text',
        frontmatter: null,
      },
      {
        relativePath: '.claude/skills/review/SKILL.md',
        kind: 'skill',
        vendor: 'claude',
        format: 'claude-skill',
        scope: { type: 'skill', pathPrefix: '.claude/skills/review' },
        lineCount: 15,
        content: 'raw skill text',
        frontmatter: { name: 'review', description: 'Review code carefully' },
      },
      {
        relativePath: '.claude/settings.local.json',
        kind: 'hook-config',
        vendor: 'claude',
        format: 'claude-settings-local',
        scope: { type: 'local', pathPrefix: '' },
        lineCount: 8,
        content: '{"token":"secret-value"}',
        local: true,
      },
    ],
    skills: [
      {
        name: 'review',
        relativePath: '.claude/skills/review/SKILL.md',
        description: 'Review code carefully',
      },
    ],
    mcpServers: [
      { name: 'github', relativePath: '.mcp.json' },
    ],
    hookConfigs: [
      {
        relativePath: '.claude/settings.local.json',
        vendor: 'claude',
        format: 'claude-settings-local',
        local: true,
      },
    ],
  };
}

describe('formatTerminal', () => {
  it('includes grade and score', () => {
    const output = formatTerminal(makeScorecardFixture());
    assert.ok(output.includes('B'));
    assert.ok(output.includes('85/100'));
  });

  it('shows verbose details when enabled', () => {
    const output = formatTerminal(makeScorecardFixture(), { verbose: true });
    assert.ok(output.includes('Some detail'));
  });

  it('hides details when not verbose', () => {
    const output = formatTerminal(makeScorecardFixture(), { verbose: false });
    assert.ok(!output.includes('Some detail'));
  });

  it('shows suggestions', () => {
    const output = formatTerminal(makeScorecardFixture());
    assert.ok(output.includes('Fix the thing'));
  });

  it('shows selected preset/profile when present', () => {
    const sc = makeScorecardFixture();
    sc.preset = 'core';
    const output = formatTerminal(sc);
    assert.ok(output.includes('profile:'));
    assert.ok(output.includes('core'));
  });
});

describe('formatJSON', () => {
  it('returns valid JSON', () => {
    const output = formatJSON(makeScorecardFixture());
    const parsed = JSON.parse(output);
    assert.equal(parsed.grade, 'B');
    assert.equal(parsed.score, 85);
  });
});

describe('formatSARIF', () => {
  it('returns valid SARIF structure', () => {
    const output = formatSARIF(makeScorecardFixture(), '/tmp/repo');
    const parsed = JSON.parse(output);
    assert.equal(parsed.version, '2.1.0');
    assert.ok(parsed.runs);
    assert.ok(parsed.runs[0].tool.driver.name, 'claude-md-lint');
    assert.ok(parsed.runs[0].results.length > 0);
  });

  it('maps severity to SARIF levels', () => {
    const output = formatSARIF(makeScorecardFixture(), '/tmp/repo');
    const parsed = JSON.parse(output);
    const result = parsed.runs[0].results[0];
    assert.equal(result.level, 'warning');
  });

  it('extracts line numbers into locations', () => {
    const output = formatSARIF(makeScorecardFixture(), '/tmp/repo');
    const parsed = JSON.parse(output);
    const loc = parsed.runs[0].results[0].locations[0];
    assert.equal(loc.physicalLocation.region.startLine, 5);
  });

  it('uses the primary file path in SARIF locations', () => {
    const sc = makeScorecardFixture();
    sc.detectedFormat = 'agents';
    sc.primaryFile = { path: 'AGENTS.md', lineCount: 20, format: 'agents' };
    sc.files = [{ path: 'AGENTS.md', lineCount: 20, type: 'root', format: 'agents' }];
    const output = formatSARIF(sc, '/tmp/repo');
    const parsed = JSON.parse(output);
    const loc = parsed.runs[0].results[0].locations[0];
    assert.equal(loc.physicalLocation.artifactLocation.uri, 'AGENTS.md');
  });
});

describe('formatMarkdown', () => {
  it('produces valid markdown with grade header', () => {
    const output = formatMarkdown(makeScorecardFixture());
    assert.ok(output.includes('## claude-md-lint: B (85/100)'));
  });

  it('includes rules table', () => {
    const output = formatMarkdown(makeScorecardFixture());
    assert.ok(output.includes('| Rule | Score | Status |'));
    assert.ok(output.includes('| test-rule |'));
    assert.ok(output.includes(':warning:'));
    assert.ok(output.includes(':white_check_mark:'));
  });

  it('includes files section', () => {
    const output = formatMarkdown(makeScorecardFixture());
    assert.ok(output.includes('### Files'));
    assert.ok(output.includes('CLAUDE.md'));
  });

  it('includes suggestions', () => {
    const output = formatMarkdown(makeScorecardFixture());
    assert.ok(output.includes('### Top Suggestions'));
    assert.ok(output.includes('Fix the thing'));
  });

  it('shows diff mode info when present', () => {
    const sc = makeScorecardFixture();
    sc.diffMode = true;
    sc.diffBase = 'main';
    sc.changedLineCount = 5;
    const output = formatMarkdown(sc);
    assert.ok(output.includes('diff mode'));
    assert.ok(output.includes('main'));
  });

  it('shows detected format when not claude', () => {
    const sc = makeScorecardFixture();
    sc.detectedFormat = 'cursorrules';
    const output = formatMarkdown(sc);
    assert.ok(output.includes('Cursor'));
  });

  it('shows AGENTS.md detected format', () => {
    const sc = makeScorecardFixture();
    sc.detectedFormat = 'agents';
    const output = formatMarkdown(sc);
    assert.ok(output.includes('AGENTS.md'));
  });

  it('shows selected preset/profile', () => {
    const sc = makeScorecardFixture();
    sc.preset = 'core';
    const output = formatMarkdown(sc);
    assert.ok(output.includes('**Profile:** core'));
  });
});

describe('source graph reporting', () => {
  it('formats source graph for terminal output', () => {
    const output = formatSourcesTerminal(makeSourceGraphFixture());
    assert.ok(output.includes('Agent Instruction Sources'));
    assert.ok(output.includes('AGENTS.md'));
    assert.ok(output.includes('review'));
    assert.ok(output.includes('github'));
  });

  it('formats source graph as markdown', () => {
    const output = formatSourcesMarkdown(makeSourceGraphFixture());
    assert.ok(output.includes('# Agent Instruction Sources'));
    assert.ok(output.includes('| `AGENTS.md` | memory | universal | agents | repo | 20 |'));
  });

  it('formats sanitized source graph JSON', () => {
    const output = formatSourcesJSON(makeSourceGraphFixture());
    const parsed = JSON.parse(output);
    assert.equal(parsed.summary.total, 3);
    assert.equal(parsed.sources[2].local, true);
    assert.ok(!output.includes('secret-value'));
    assert.ok(!output.includes('raw instruction text'));
  });

  it('summarizes source graphs without raw content', () => {
    const report = summarizeSourceGraph(makeSourceGraphFixture());
    assert.equal(report.sources[1].frontmatterKeys.includes('description'), true);
    assert.equal(Object.hasOwn(report.sources[0], 'content'), false);
  });
});
