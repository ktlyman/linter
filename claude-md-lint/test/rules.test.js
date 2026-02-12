'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

// Helper to build a minimal context
function makeContext(claudeMdContent, opts = {}) {
  const ctx = {
    repoPath: '/tmp/test-repo',
    claudeMd: null,
    readmeMd: null,
    claudeDir: null,
    ruleFiles: opts.ruleFiles || [],
    subprojects: [],
  };

  if (claudeMdContent !== null) {
    ctx.claudeMd = {
      path: '/tmp/test-repo/CLAUDE.md',
      relativePath: 'CLAUDE.md',
      content: claudeMdContent,
      lines: claudeMdContent.split('\n'),
      lineCount: claudeMdContent.split('\n').length,
    };
  }

  if (opts.readmeContent) {
    ctx.readmeMd = {
      path: '/tmp/test-repo/README.md',
      relativePath: 'README.md',
      content: opts.readmeContent,
      lines: opts.readmeContent.split('\n'),
      lineCount: opts.readmeContent.split('\n').length,
    };
  }

  return ctx;
}

// ── context-budget ──────────────────────────────────
const contextBudget = require('../lib/rules/context-budget');

describe('context-budget', () => {
  it('passes for short CLAUDE.md', () => {
    const ctx = makeContext('# Title\n- Rule 1\n');
    const result = contextBudget.check(ctx);
    assert.equal(result.score, 10);
    assert.ok(result.passed);
  });

  it('warns for 151-200 lines', () => {
    const content = Array(160).fill('line').join('\n');
    const ctx = makeContext(content);
    const result = contextBudget.check(ctx);
    assert.equal(result.score, 5);
    assert.ok(result.passed);
  });

  it('fails for >200 lines', () => {
    const content = Array(210).fill('line').join('\n');
    const ctx = makeContext(content);
    const result = contextBudget.check(ctx);
    assert.equal(result.score, 0);
    assert.ok(!result.passed);
  });

  it('deducts for long rule files', () => {
    const ctx = makeContext('# Short\n', {
      ruleFiles: [{ relativePath: '.claude/rules/big.md', lineCount: 100 }],
    });
    const result = contextBudget.check(ctx);
    assert.ok(result.score < 10);
  });
});

// ── validation-commands ─────────────────────────────
const validationCommands = require('../lib/rules/validation-commands');

describe('validation-commands', () => {
  it('detects npm test', () => {
    const ctx = makeContext('- Run `npm test` before committing\n');
    const result = validationCommands.check(ctx);
    assert.equal(result.score, 15);
    assert.ok(result.passed);
  });

  it('detects pytest', () => {
    const ctx = makeContext('- MUST run `pytest` for all tests\n');
    const result = validationCommands.check(ctx);
    assert.ok(result.passed);
  });

  it('detects cargo build', () => {
    const ctx = makeContext('- Run `cargo build` and `cargo test`\n');
    const result = validationCommands.check(ctx);
    assert.ok(result.passed);
  });

  it('fails when no commands found', () => {
    const ctx = makeContext('# Project\n\nSome description\n');
    const result = validationCommands.check(ctx);
    assert.equal(result.score, 0);
    assert.ok(!result.passed);
  });
});

// ── tier-separation ─────────────────────────────────
const tierSeparation = require('../lib/rules/tier-separation');

describe('tier-separation', () => {
  it('passes clean CLAUDE.md', () => {
    const ctx = makeContext('# CLAUDE.md\n\n## Commands\n\n- MUST run tests\n');
    const result = tierSeparation.check(ctx);
    assert.equal(result.score, 10);
  });

  it('flags getting started section', () => {
    const ctx = makeContext('## Getting Started\n\nInstall the thing\n');
    const result = tierSeparation.check(ctx);
    assert.ok(result.score < 10);
  });

  it('flags deployment guide', () => {
    const ctx = makeContext('## Deployment Guide\n\nDeploy to prod\n');
    const result = tierSeparation.check(ctx);
    assert.ok(result.score < 10);
  });
});

// ── instruction-signaling ───────────────────────────
const instructionSignaling = require('../lib/rules/instruction-signaling');

describe('instruction-signaling', () => {
  it('scores 10 when all bullets have signals', () => {
    const ctx = makeContext('- You MUST use strict mode\n- You SHOULD run tests\n');
    const result = instructionSignaling.check(ctx);
    assert.equal(result.score, 10);
  });

  it('scores low when bullets lack signals', () => {
    const ctx = makeContext('- Use strict mode\n- Run tests\n- Deploy to prod\n');
    const result = instructionSignaling.check(ctx);
    assert.ok(result.score < 5);
  });
});

// ── duplication-detection ───────────────────────────
const duplicationDetection = require('../lib/rules/duplication-detection');

describe('duplication-detection', () => {
  it('passes when no README exists', () => {
    const ctx = makeContext('# CLAUDE.md\n');
    const result = duplicationDetection.check(ctx);
    assert.equal(result.score, 10);
  });

  it('passes when content is distinct', () => {
    const ctx = makeContext('- MUST run tests before committing\n', {
      readmeContent: '# Project Name\n\nA cool project description\n',
    });
    const result = duplicationDetection.check(ctx);
    assert.equal(result.score, 10);
  });

  it('detects duplicated lines', () => {
    const shared = 'This is a sufficiently long line that should be detected as duplicate content';
    const ctx = makeContext(`# CLAUDE.md\n${shared}\n`, {
      readmeContent: `# README\n${shared}\n`,
    });
    const result = duplicationDetection.check(ctx);
    assert.ok(result.score < 10);
  });
});

// ── one-instruction-per-bullet ──────────────────────
const oneInstructionPerBullet = require('../lib/rules/one-instruction-per-bullet');

describe('one-instruction-per-bullet', () => {
  it('passes for single-instruction bullets', () => {
    const ctx = makeContext('- Run the tests\n- Build the project\n');
    const result = oneInstructionPerBullet.check(ctx);
    assert.equal(result.score, 10);
  });

  it('flags multi-instruction bullets', () => {
    const ctx = makeContext('- Run the tests. Build the project. Deploy to staging.\n');
    const result = oneInstructionPerBullet.check(ctx);
    assert.ok(result.score < 10);
  });
});

// ── positive-negative-examples ──────────────────────
const positiveNegativeExamples = require('../lib/rules/positive-negative-examples');

describe('positive-negative-examples', () => {
  it('passes when negatives have instead guidance', () => {
    const ctx = makeContext('- MUST NOT use var; instead, use const or let\n');
    const result = positiveNegativeExamples.check(ctx);
    assert.equal(result.score, 10);
  });

  it('flags negatives without guidance', () => {
    const ctx = makeContext('- NEVER use eval\n- DO NOT hardcode values\n');
    const result = positiveNegativeExamples.check(ctx);
    assert.ok(result.score < 10);
  });
});

// ── directory-structure ─────────────────────────────
const directoryStructure = require('../lib/rules/directory-structure');

describe('directory-structure', () => {
  it('passes when no rule files exist', () => {
    const ctx = makeContext('# CLAUDE.md\n');
    const result = directoryStructure.check(ctx);
    assert.equal(result.score, 10);
  });

  it('flags vague filenames', () => {
    const ctx = makeContext('# CLAUDE.md\n', {
      ruleFiles: [{ name: 'rule1', relativePath: '.claude/rules/rule1.md', frontmatter: null }],
    });
    const result = directoryStructure.check(ctx);
    assert.ok(result.score < 10);
  });

  it('passes for descriptive filenames', () => {
    const ctx = makeContext('# CLAUDE.md\n', {
      ruleFiles: [{ name: 'authentication-rules', relativePath: '.claude/rules/authentication-rules.md', frontmatter: null }],
    });
    const result = directoryStructure.check(ctx);
    assert.equal(result.score, 10);
  });
});

// ── staleness-signals ───────────────────────────────
const stalenessSignals = require('../lib/rules/staleness-signals');

describe('staleness-signals', () => {
  it('passes clean content', () => {
    const ctx = makeContext('# CLAUDE.md\n\n- MUST run tests\n');
    const result = stalenessSignals.check(ctx);
    assert.equal(result.score, 5);
  });

  it('detects TODO markers', () => {
    const ctx = makeContext('- TODO: add more rules\n');
    const result = stalenessSignals.check(ctx);
    assert.ok(result.score < 5);
  });

  it('detects FIXME markers', () => {
    const ctx = makeContext('- FIXME: broken link\n');
    const result = stalenessSignals.check(ctx);
    assert.ok(result.score < 5);
  });
});

// ── security-invariants ─────────────────────────────
const securityInvariants = require('../lib/rules/security-invariants');

describe('security-invariants', () => {
  it('scores based on unique security topics', () => {
    const ctx = makeContext(
      '- Handle secrets carefully\n- Protect credentials\n- Guard .env files\n- Protect sensitive data\n'
    );
    const result = securityInvariants.check(ctx);
    assert.equal(result.score, 10);
  });

  it('scores 0 with no security content', () => {
    const ctx = makeContext('# Project\n\n- Run tests\n');
    const result = securityInvariants.check(ctx);
    assert.equal(result.score, 0);
  });

  it('matches .env with space prefix', () => {
    const ctx = makeContext('- Protect .env files\n');
    const result = securityInvariants.check(ctx);
    assert.ok(result.score > 0);
  });
});
