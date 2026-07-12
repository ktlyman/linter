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

  it('preserves fenced commands byte-for-byte when removing staleness markers', () => {
    const fence = '```bash\ngrep -rn "TODO" src/\nFIXME_TOKEN=1 make check\n```';
    const content = '- TODO: write tests\n\n' + fence + '\n\n- Regular line\n';
    const ctx = makeContext(content);
    const results = [
      { name: 'staleness-signals', score: 4, maxPoints: 5 },
    ];
    const { content: fixed, fixes } = applyFixes(ctx, results);
    assert.ok(fixes.length > 0);
    // The fenced block survives untouched
    assert.ok(fixed.includes(fence));
    assert.ok(fixed.includes('grep -rn "TODO" src/'));
    // The prose TODO outside the fence is still removed
    assert.ok(!fixed.split('\n')[0].includes('TODO'));
  });

  it('does not treat fenced headings as section boundaries when reordering', () => {
    const content = [
      '# Project',
      '',
      '## Security',
      '- MUST NOT expose secrets',
      '',
      '```markdown',
      '## Commands',
      'Example heading inside a fence',
      '```',
      '',
      '## Commands',
      '- MUST run tests',
    ].join('\n');
    const ctx = makeContext(content);
    const results = [
      { name: 'section-ordering', score: 1, maxPoints: 5 },
    ];
    const { content: fixed, fixes } = applyFixes(ctx, results);
    assert.ok(fixes.length > 0);
    // The fence stays intact and its example heading travels with Security
    assert.ok(fixed.includes('```markdown\n## Commands\nExample heading inside a fence\n```'));
    // No dangling fence: fence markers still pair up
    const fenceCount = fixed.split('\n').filter((l) => l.startsWith('```')).length;
    assert.equal(fenceCount % 2, 0);
    // The real Commands section moved before Security
    const lines = fixed.split('\n');
    const realCmdIdx = lines.findIndex((l, i) => l === '## Commands' && lines[i + 1] === '- MUST run tests');
    const secIdx = lines.findIndex((l) => l === '## Security');
    assert.ok(realCmdIdx >= 0);
    assert.ok(realCmdIdx < secIdx);
  });

  it('does not rewrite fenced bullets for signaling or bullet splitting', () => {
    const fence = '```markdown\n- run tests. build the app.\n- use eslint\n```';
    const content = '# Project\n\n' + fence + '\n';
    const ctx = makeContext(content);
    const results = [
      { name: 'one-instruction-per-bullet', score: 3, maxPoints: 5 },
      { name: 'instruction-signaling', score: 3, maxPoints: 5 },
    ];
    const { content: fixed, fixes } = applyFixes(ctx, results);
    assert.equal(fixes.length, 0);
    assert.equal(fixed, content);
  });

  it('does not split sections at fenced headings when extracting for context budget', () => {
    const sections = [
      '# Project',
      '',
      '## Commands',
      '```markdown',
      '## Fake Heading Inside Fence',
      '```',
      ...Array(160).fill('- MUST run tests'),
      '',
      '## Testing',
      '- Short section',
    ];
    const content = sections.join('\n');
    const ctx = makeContext(content);
    const results = [
      { name: 'context-budget', score: 0, maxPoints: 10 },
    ];
    const { fixes } = applyFixes(ctx, results);
    const budgetFix = fixes.find((f) => f.rule === 'context-budget');
    assert.ok(budgetFix);
    const commandsFile = budgetFix.extractedFiles.find((f) => f.name === 'commands.md');
    assert.ok(commandsFile);
    // The whole fence stays inside the extracted Commands section
    assert.ok(commandsFile.content.includes('```markdown\n## Fake Heading Inside Fence\n```'));
    assert.ok(!budgetFix.extractedFiles.some((f) => f.name.includes('fake-heading')));
  });

  it('keeps both sections when extracted section slugs collide', () => {
    const sections = [
      '# Project',
      ...Array(60).fill('Preamble filler line'),
      '',
      '## Deploy: Steps',
      '- first-deploy-marker',
      ...Array(99).fill('- First deploy detail'),
      '',
      '## Deploy Steps',
      '- second-deploy-marker',
      ...Array(99).fill('- Second deploy detail'),
    ];
    const content = sections.join('\n');
    const ctx = makeContext(content);
    const results = [
      { name: 'context-budget', score: 0, maxPoints: 10 },
    ];
    const { content: fixed, fixes } = applyFixes(ctx, results);
    const budgetFix = fixes.find((f) => f.rule === 'context-budget');
    assert.ok(budgetFix);
    assert.equal(budgetFix.extractedFiles.length, 2);
    // Filenames must be unique so writeFixed cannot overwrite one with the other
    const names = budgetFix.extractedFiles.map((f) => f.name);
    assert.equal(new Set(names).size, 2);
    // No content is lost: every section's marker survives in some extracted file
    const allExtracted = budgetFix.extractedFiles.map((f) => f.content).join('\n');
    assert.ok(allExtracted.includes('first-deploy-marker'));
    assert.ok(allExtracted.includes('second-deploy-marker'));
    // Extraction references point at the unique filenames
    for (const name of names) {
      assert.ok(fixed.includes(`.claude/rules/${name}`));
    }
  });
});
