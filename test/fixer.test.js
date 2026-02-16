'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { applyFixes } = require('../lib/fixer');

function makeContext(content) {
  return {
    repoPath: '/tmp/test',
    claudeMd: {
      path: '/tmp/test/CLAUDE.md',
      content,
      lines: content.split('\n'),
      lineCount: content.split('\n').length,
    },
  };
}

describe('applyFixes', () => {
  it('removes TODO markers', () => {
    const ctx = makeContext('- TODO: write tests\n- Regular line\n');
    const results = [
      { name: 'staleness-signals', score: 4, maxPoints: 5 },
    ];
    const { content, fixes } = applyFixes(ctx, results);
    assert.ok(!content.includes('TODO'));
    assert.ok(fixes.length > 0);
  });

  it('does not fix rules at full score', () => {
    const ctx = makeContext('- MUST run tests\n');
    const results = [
      { name: 'staleness-signals', score: 5, maxPoints: 5 },
    ];
    const { fixes } = applyFixes(ctx, results);
    assert.equal(fixes.length, 0);
  });

  it('adds instead guidance to negative-only rules', () => {
    const ctx = makeContext('- NEVER use eval\n');
    const results = [
      { name: 'positive-negative-examples', score: 5, maxPoints: 10 },
    ];
    const { content, fixes } = applyFixes(ctx, results);
    assert.ok(content.includes('instead'));
    assert.ok(fixes.length > 0);
  });

  it('extracts sections for oversized CLAUDE.md', () => {
    const sections = [
      '# Project',
      '',
      '## Commands',
      ...Array(20).fill('- MUST run tests'),
      '',
      '## Architecture',
      ...Array(40).fill('- Component description line'),
      '',
      '## Standards',
      ...Array(40).fill('- Code standard line'),
      '',
      '## Security',
      ...Array(40).fill('- Security rule line'),
      '',
      '## Testing',
      ...Array(30).fill('- Test instruction'),
    ];
    const content = sections.join('\n');
    const ctx = makeContext(content);
    const results = [
      { name: 'context-budget', score: 0, maxPoints: 10 },
    ];
    const { content: fixed, fixes } = applyFixes(ctx, results);
    assert.ok(fixes.length > 0);
    assert.ok(fixes[0].extractedFiles);
    assert.ok(fixes[0].extractedFiles.length > 0);
    assert.ok(fixed.split('\n').length < content.split('\n').length);
  });

  it('does not extract from short CLAUDE.md', () => {
    const ctx = makeContext('# Project\n\n## Commands\n\n- Run tests\n');
    const results = [
      { name: 'context-budget', score: 5, maxPoints: 10 },
    ];
    const { fixes } = applyFixes(ctx, results);
    // context-budget fixer should not extract since file is short
    const budgetFix = fixes.find((f) => f.rule === 'context-budget');
    assert.equal(budgetFix, undefined);
  });

  it('names extracted files after section titles', () => {
    const sections = [
      '# Project',
      '',
      '## Code Standards',
      ...Array(80).fill('- Standard line'),
      '',
      '## Error Handling',
      ...Array(80).fill('- Error handling line'),
    ];
    const content = sections.join('\n');
    const ctx = makeContext(content);
    const results = [
      { name: 'context-budget', score: 0, maxPoints: 10 },
    ];
    const { fixes } = applyFixes(ctx, results);
    const budgetFix = fixes.find((f) => f.rule === 'context-budget');
    assert.ok(budgetFix);
    const names = budgetFix.extractedFiles.map((f) => f.name);
    assert.ok(names.some((n) => n.includes('code-standards')));
  });

  it('reorders sections to canonical order', () => {
    const content = [
      '# Project',
      '',
      '## Security',
      '- MUST NOT expose secrets',
      '',
      '## Commands',
      '- MUST run tests',
      '',
      '## Architecture',
      '- Main entry is index.js',
    ].join('\n');
    const ctx = makeContext(content);
    const results = [
      { name: 'section-ordering', score: 1, maxPoints: 5 },
    ];
    const { content: fixed, fixes } = applyFixes(ctx, results);
    assert.ok(fixes.length > 0);
    const lines = fixed.split('\n');
    const cmdIdx = lines.findIndex((l) => l.includes('## Commands'));
    const archIdx = lines.findIndex((l) => l.includes('## Architecture'));
    const secIdx = lines.findIndex((l) => l.includes('## Security'));
    assert.ok(cmdIdx < archIdx);
    assert.ok(archIdx < secIdx);
  });

  it('does not reorder already-sorted sections', () => {
    const content = [
      '# Project',
      '',
      '## Commands',
      '- MUST run tests',
      '',
      '## Security',
      '- MUST NOT expose secrets',
    ].join('\n');
    const ctx = makeContext(content);
    const results = [
      { name: 'section-ordering', score: 3, maxPoints: 5 },
    ];
    const { fixes } = applyFixes(ctx, results);
    const orderFix = fixes.find((f) => f.rule === 'section-ordering');
    assert.equal(orderFix, undefined);
  });

  it('breaks long bullets at clause boundaries', () => {
    const longBullet = '- ' + 'A'.repeat(100) + '; ' + 'B'.repeat(100) + '; ' + 'C'.repeat(50);
    const ctx = makeContext(longBullet + '\n');
    const results = [
      { name: 'readability', score: 3, maxPoints: 5 },
    ];
    const { content: fixed, fixes } = applyFixes(ctx, results);
    assert.ok(fixes.length > 0);
    const bulletLines = fixed.split('\n').filter((l) => l.startsWith('- '));
    assert.ok(bulletLines.length >= 2);
  });

  it('does not break short bullets', () => {
    const content = '- Short bullet under 200 chars\n';
    const ctx = makeContext(content);
    const results = [
      { name: 'readability', score: 3, maxPoints: 5 },
    ];
    const { fixes } = applyFixes(ctx, results);
    const readFix = fixes.find((f) => f.rule === 'readability');
    assert.equal(readFix, undefined);
  });

  it('does not break bullets inside code blocks', () => {
    const content = '```\n- ' + 'X'.repeat(250) + '\n```\n';
    const ctx = makeContext(content);
    const results = [
      { name: 'readability', score: 3, maxPoints: 5 },
    ];
    const { fixes } = applyFixes(ctx, results);
    const readFix = fixes.find((f) => f.rule === 'readability');
    assert.equal(readFix, undefined);
  });
});
