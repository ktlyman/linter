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

  it('attributes rule-file findings to the rule file, not the primary file', () => {
    const ctx = makeContext('# Short\n', {
      ruleFiles: [{ relativePath: '.claude/rules/big.md', lineCount: 100 }],
    });
    const result = contextBudget.check(ctx);
    const ruleDetail = result.details.find((d) => d.file === '.claude/rules/big.md');
    assert.ok(ruleDetail, 'expected a structured detail attributed to the rule file');
    assert.equal(ruleDetail.line, 1);
    assert.match(ruleDetail.message, /exceeds 80-line limit/);
  });

  it('emits structured details with line anchor for oversized primary file', () => {
    const content = Array(210).fill('line').join('\n');
    const ctx = makeContext(content);
    const result = contextBudget.check(ctx);
    assert.equal(result.details[0].file, 'CLAUDE.md');
    assert.equal(result.details[0].line, 1);
    assert.match(result.details[0].message, /exceeds 200-line hard limit/);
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

  it('does not count prose "make sure" as a command', () => {
    const ctx = makeContext('Always make sure your changes are reviewed before merging.\n');
    const result = validationCommands.check(ctx);
    assert.equal(result.score, 0);
    assert.ok(!result.passed);
  });

  it('does not count bare prose "make" or "make a/it/changes"', () => {
    const ctx = makeContext('You can make it work.\nPlease make a branch first, then make changes.\n');
    const result = validationCommands.check(ctx);
    assert.ok(!result.passed);
  });

  it('counts make with a plausible target in prose', () => {
    const ctx = makeContext('- Run make lint before committing\n');
    const result = validationCommands.check(ctx);
    assert.ok(result.passed);
    assert.equal(result.details[0].message, 'Found command "make lint"');
  });

  it('counts bare make inside inline code', () => {
    const ctx = makeContext('- Run `make` before committing\n');
    const result = validationCommands.check(ctx);
    assert.ok(result.passed);
  });

  it('counts make inside a fenced code block', () => {
    const ctx = makeContext('# Build\n\n```bash\nmake\n```\n');
    const result = validationCommands.check(ctx);
    assert.ok(result.passed);
  });

  it('emits structured details with file and line', () => {
    const ctx = makeContext('- Run `npm test` before committing\n');
    const result = validationCommands.check(ctx);
    assert.equal(result.details[0].file, 'CLAUDE.md');
    assert.equal(result.details[0].line, 1);
    assert.match(result.details[0].message, /Found command/);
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

  it('ignores bash comments inside fenced code blocks', () => {
    const ctx = makeContext(
      '# CLAUDE.md\n\n```bash\n# install dependencies\nnpm ci\n# status check\nnpm test\n```\n'
    );
    const result = tierSeparation.check(ctx);
    assert.equal(result.score, 10);
    assert.ok(result.passed);
  });

  it('still flags real headings outside fences and emits structured details', () => {
    const ctx = makeContext('## Installation\n\n```bash\n# install dependencies\n```\n');
    const result = tierSeparation.check(ctx);
    assert.ok(!result.passed);
    assert.equal(result.details.length, 1);
    assert.equal(result.details[0].file, 'CLAUDE.md');
    assert.equal(result.details[0].line, 1);
    assert.match(result.details[0].message, /installation section/);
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

  it('docks points for emphasis dilution when a large file is all MUST', () => {
    const bullets = [];
    for (let i = 0; i < 16; i++) bullets.push(`- You MUST run check number ${i}`);
    const ctx = makeContext(bullets.join('\n') + '\n');
    const result = instructionSignaling.check(ctx);
    assert.equal(result.score, 8);
    const dilution = result.details.find(
      (d) => d && d.message && /Emphasis dilution/.test(d.message)
    );
    assert.ok(dilution, 'expected an emphasis-dilution detail');
  });

  it('does not dock a large file with a reasonable MUST/SHOULD mix', () => {
    const bullets = [];
    for (let i = 0; i < 8; i++) bullets.push(`- You MUST run check number ${i}`);
    for (let i = 0; i < 8; i++) bullets.push(`- You SHOULD verify output number ${i}`);
    const ctx = makeContext(bullets.join('\n') + '\n');
    const result = instructionSignaling.check(ctx);
    assert.equal(result.score, 10);
    assert.ok(!result.details.some((d) => d && d.message && /Emphasis dilution/.test(d.message)));
  });

  it('does not dock small files that are all MUST', () => {
    const ctx = makeContext('- You MUST use strict mode\n- You MUST run tests\n');
    const result = instructionSignaling.check(ctx);
    assert.equal(result.score, 10);
  });

  it('emits structured details for ambiguous bullets', () => {
    const ctx = makeContext('- You MUST use strict mode\n- Run tests\n');
    const result = instructionSignaling.check(ctx);
    const ambiguousDetail = result.details.find(
      (d) => d && d.message && /Ambiguous instruction/.test(d.message)
    );
    assert.ok(ambiguousDetail);
    assert.equal(ambiguousDetail.file, 'CLAUDE.md');
    assert.equal(ambiguousDetail.line, 2);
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
    assert.equal(result.details[0].file, 'CLAUDE.md');
    assert.equal(result.details[0].line, 1);
    assert.match(result.details[0].message, /Bullet has \d+ instructions/);
  });

  it('treats a prohibition plus "instead" remedy as one instruction', () => {
    const ctx = makeContext('- Do not use pip. Use uv instead.\n');
    const result = oneInstructionPerBullet.check(ctx);
    assert.equal(result.score, 10);
    assert.ok(result.passed);
  });

  it('accepts the positive-negative-examples recommended fix shape', () => {
    const content = '- MUST NOT use var. Instead, use const or let.\n';
    const bulletResult = oneInstructionPerBullet.check(makeContext(content));
    assert.ok(bulletResult.passed, 'one-instruction-per-bullet should not flag the remedy');
    const pnResult = positiveNegativeExamples.check(makeContext(content));
    assert.ok(pnResult.passed, 'positive-negative-examples should reward the remedy');
  });

  it('still flags two unrelated instructions even when one mentions instead', () => {
    const ctx = makeContext('- Run the tests. Use uv instead of pip.\n');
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
    assert.equal(result.details[0].file, '.claude/rules/rule1.md');
    assert.match(result.details[0].message, /Non-descriptive filename/);
  });

  it('attributes frontmatter findings to the rule file at line 1', () => {
    const ctx = makeContext('# CLAUDE.md\n', {
      ruleFiles: [
        { name: 'auth-rules', relativePath: '.claude/rules/auth-rules.md', frontmatter: { description: 'x' } },
      ],
    });
    const result = directoryStructure.check(ctx);
    assert.ok(result.score < 10);
    assert.equal(result.details[0].file, '.claude/rules/auth-rules.md');
    assert.equal(result.details[0].line, 1);
    assert.match(result.details[0].message, /missing paths\/globs/);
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

  it('emits structured details so suppression and --diff can match lines', () => {
    const ctx = makeContext('# CLAUDE.md\n- TODO: add more rules\n');
    const result = stalenessSignals.check(ctx);
    assert.equal(result.details.length, 1);
    assert.equal(result.details[0].file, 'CLAUDE.md');
    assert.equal(result.details[0].line, 2);
    assert.match(result.details[0].message, /Found "TODO"/);
  });

  it('attributes rule-file findings to the rule file', () => {
    const ruleContent = '# Deploy\n\nWIP: finish this\n';
    const ctx = makeContext('# CLAUDE.md\n', {
      ruleFiles: [
        {
          relativePath: '.claude/rules/deploy.md',
          content: ruleContent,
          lines: ruleContent.split('\n'),
          lineCount: ruleContent.split('\n').length,
        },
      ],
    });
    const result = stalenessSignals.check(ctx);
    assert.equal(result.details.length, 1);
    assert.equal(result.details[0].file, '.claude/rules/deploy.md');
    assert.equal(result.details[0].line, 3);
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
