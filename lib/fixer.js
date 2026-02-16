'use strict';

const fs = require('fs');
const path = require('path');
const { extractBullets } = require('./parser');

/**
 * Autofix module for claude-md-lint.
 * Each fix function takes a context and returns { fixed: boolean, description, content }.
 */

const FIXERS = {
  'context-budget': fixContextBudget,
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
      const fix = { rule: result.name, description: fixResult.description };
      if (fixResult.extractedFiles) {
        fix.extractedFiles = fixResult.extractedFiles;
      }
      fixes.push(fix);
    }
  }

  return { content, fixes };
}

/**
 * Writes fixed content back to CLAUDE.md.
 * Also writes any extracted files from the context-budget fixer.
 */
function writeFixed(context, content, fixes) {
  fs.writeFileSync(context.claudeMd.path, content, 'utf8');

  if (!fixes) return;

  for (const fix of fixes) {
    if (!fix.extractedFiles) continue;
    const rulesDir = path.join(context.repoPath, '.claude', 'rules');
    fs.mkdirSync(rulesDir, { recursive: true });
    for (const file of fix.extractedFiles) {
      fs.writeFileSync(path.join(rulesDir, file.name), file.content, 'utf8');
    }
  }
}

/**
 * Extracts large sections from an oversized CLAUDE.md into .claude/rules/ files.
 * Targets level-2 headings, extracting the largest sections first until the
 * file is within the 150-line budget.
 */
function fixContextBudget(content, context) {
  const lines = content.split('\n');
  const TARGET_LINES = 150;

  if (lines.length <= TARGET_LINES) {
    return { fixed: false, content, description: '' };
  }

  // Parse sections by heading
  const sections = [];
  let currentSection = null;

  for (let i = 0; i < lines.length; i++) {
    const headingMatch = lines[i].match(/^(#{1,3})\s+(.+)/);
    if (headingMatch) {
      if (currentSection) {
        currentSection.endLine = i - 1;
        sections.push(currentSection);
      }
      currentSection = {
        level: headingMatch[1].length,
        title: headingMatch[2].trim(),
        startLine: i,
        endLine: lines.length - 1,
      };
    }
  }
  if (currentSection) {
    currentSection.endLine = lines.length - 1;
    sections.push(currentSection);
  }

  // Only extract level-2 sections, sorted by size descending
  const extractable = sections
    .filter((s) => s.level === 2)
    .map((s) => ({ ...s, lineCount: s.endLine - s.startLine + 1 }))
    .sort((a, b) => b.lineCount - a.lineCount);

  if (extractable.length === 0) {
    return { fixed: false, content, description: '' };
  }

  // Pick sections to extract until we are within budget
  let currentTotal = lines.length;
  const toExtract = [];

  for (const section of extractable) {
    if (currentTotal <= TARGET_LINES) break;
    if (section.lineCount < 5) continue;
    toExtract.push(section);
    currentTotal -= section.lineCount;
  }

  if (toExtract.length === 0) {
    return { fixed: false, content, description: '' };
  }

  // Process in reverse line order to maintain indices
  const sortedByLine = [...toExtract].sort((a, b) => b.startLine - a.startLine);
  const extractedFiles = [];
  let newLines = [...lines];

  for (const section of sortedByLine) {
    const sectionLines = lines.slice(section.startLine, section.endLine + 1);
    const sectionContent = sectionLines.join('\n');
    const slug = section.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    extractedFiles.push({ name: `${slug}.md`, content: sectionContent });

    // Replace the section with a brief reference
    newLines.splice(
      section.startLine,
      section.endLine - section.startLine + 1,
      `<!-- Extracted to .claude/rules/${slug}.md -->`
    );
  }

  // Clean up consecutive blank lines left after extraction
  const cleaned = [];
  let prevBlank = false;
  for (const line of newLines) {
    const isBlank = line.trim() === '';
    if (isBlank && prevBlank) continue;
    cleaned.push(line);
    prevBlank = isBlank;
  }

  return {
    fixed: true,
    content: cleaned.join('\n'),
    description: `Extracted ${toExtract.length} section(s) to .claude/rules/ to reduce file from ${lines.length} to ~${cleaned.length} lines`,
    extractedFiles,
  };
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
