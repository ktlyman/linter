'use strict';

const fs = require('fs');
const { extractBullets } = require('./parser');

/**
 * Autofix module for claude-md-lint.
 * Each fix function takes a context and returns { fixed: boolean, description, content }.
 */

const FIXERS = {
  'staleness-signals': fixStalenessSignals,
  'positive-negative-examples': fixPositiveNegative,
  'one-instruction-per-bullet': fixMultiInstructionBullets,
  'instruction-signaling': fixInstructionSignaling,
};

/**
 * Applies all available fixes to the CLAUDE.md content.
 * Returns { content, fixes } where fixes is an array of descriptions.
 */
function applyFixes(context, ruleResults) {
  if (!context.claudeMd) {
    return { content: null, fixes: [] };
  }

  let content = context.claudeMd.content;
  const fixes = [];

  for (const result of ruleResults) {
    if (result.score === result.maxPoints) continue;
    const fixer = FIXERS[result.name];
    if (!fixer) continue;

    const fixResult = fixer(content, context, result);
    if (fixResult.fixed) {
      content = fixResult.content;
      fixes.push({ rule: result.name, description: fixResult.description });
    }
  }

  return { content, fixes };
}

/**
 * Writes fixed content back to CLAUDE.md.
 */
function writeFixed(context, content) {
  fs.writeFileSync(context.claudeMd.path, content, 'utf8');
}

function fixStalenessSignals(content) {
  const patterns = [
    { pattern: /\bTODO\b:?\s*/g, replacement: '' },
    { pattern: /\bFIXME\b:?\s*/g, replacement: '' },
    { pattern: /\bHACK\b:?\s*/g, replacement: '' },
    { pattern: /\bXXX\b:?\s*/g, replacement: '' },
    { pattern: /\bTBD\b/g, replacement: '(to be determined)' },
    { pattern: /\bWIP\b/g, replacement: '(in progress)' },
  ];

  let fixed = false;
  let result = content;
  for (const { pattern, replacement } of patterns) {
    const before = result;
    result = result.replace(pattern, replacement);
    if (result !== before) fixed = true;
  }

  return {
    fixed,
    content: result,
    description: 'Removed staleness markers (TODO, FIXME, etc.)',
  };
}

function fixPositiveNegative(content, context) {
  const lines = content.split('\n');
  const bullets = extractBullets(content);
  const NEGATIVE_PATTERNS = [
    /\bDO NOT\b/, /\bNEVER\b/, /\bMUST NOT\b/, /\bSHALL NOT\b/,
    /\bSHOULD NOT\b/, /\bdon['']t\b/i, /\bavoid\b/i, /\bforbidden\b/i,
  ];
  const POSITIVE_SIGNALS = [/\binstead\b/i, /\bprefer\b/i, /\brather\b/i];

  let fixed = false;
  const newLines = [...lines];

  for (const bullet of bullets) {
    const isNegative = NEGATIVE_PATTERNS.some((p) => p.test(bullet.text));
    if (!isNegative) continue;
    const hasPositive = POSITIVE_SIGNALS.some((p) => p.test(bullet.text));
    if (hasPositive) continue;

    // Add "; instead, <guidance>" stub to the line
    const lineIdx = bullet.lineNumber - 1;
    const line = newLines[lineIdx];
    if (line && !line.includes('instead')) {
      newLines[lineIdx] = line.replace(/\s*$/, '; instead, use the recommended approach');
      fixed = true;
    }
  }

  return {
    fixed,
    content: newLines.join('\n'),
    description: 'Added "instead" guidance stubs to negative-only rules',
  };
}

function fixMultiInstructionBullets(content) {
  const lines = content.split('\n');
  const ACTION_VERB = /\b(use|run|add|create|delete|remove|update|set|configure|ensure|check|verify|include|exclude|avoid|prefer|keep|maintain|write|read|install|deploy|commit|push|pull|test|lint|format|build)\b/i;

  const newLines = [];
  let fixed = false;

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^(\s*[-*+]\s+)(.+)/);
    if (!match) {
      newLines.push(lines[i]);
      continue;
    }

    const prefix = match[1];
    const text = match[2];
    const sentences = text.split(/(?<=[.!])\s+/).filter((s) => s.trim().length > 0);

    if (sentences.length < 2) {
      newLines.push(lines[i]);
      continue;
    }

    const actionSentences = sentences.filter((s) => ACTION_VERB.test(s));
    if (actionSentences.length < 2) {
      newLines.push(lines[i]);
      continue;
    }

    // Split into separate bullets
    for (const sentence of sentences) {
      newLines.push(prefix + sentence);
    }
    fixed = true;
  }

  return {
    fixed,
    content: newLines.join('\n'),
    description: 'Split multi-instruction bullets into separate bullets',
  };
}

function fixInstructionSignaling(content) {
  const lines = content.split('\n');
  const ACTION_VERBS = /^(\s*[-*+]\s+)(You\s+)?(use|run|add|create|delete|remove|update|set|configure|ensure|check|verify|include|exclude|keep|maintain|write|read|install|deploy|commit|push|pull|test|lint|format|build)\b/i;
  const HAS_SIGNAL = /\b(MUST|MUST NOT|SHALL|SHALL NOT|REQUIRED|NEVER|ALWAYS|DO NOT|SHOULD|SHOULD NOT|RECOMMENDED|MAY|OPTIONAL|PREFER|AVOID)\b/;

  let fixed = false;
  const newLines = lines.map((line) => {
    if (!ACTION_VERBS.test(line)) return line;
    if (HAS_SIGNAL.test(line)) return line;

    // Add SHOULD before the action verb
    const replaced = line.replace(
      /^(\s*[-*+]\s+)(You\s+)?(use|run|add|create|ensure|check|verify|keep|maintain|write|read|install|test|lint|format|build)/i,
      (_, prefix, _you, verb) => `${prefix}You SHOULD ${verb.toLowerCase()}`
    );
    if (replaced !== line) fixed = true;
    return replaced;
  });

  return {
    fixed,
    content: newLines.join('\n'),
    description: 'Added SHOULD signaling to ambiguous instruction bullets',
  };
}

module.exports = { applyFixes, writeFixed, FIXERS };
