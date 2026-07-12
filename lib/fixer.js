'use strict';

const fs = require('fs');
const path = require('path');
const { extractBullets } = require('./parser');
const { fencedLineMask } = require('./rule-utils');

/**
 * Autofix module for claude-md-lint.
 * Each fix function takes a context and returns { fixed: boolean, description, content }.
 */

const FIXERS = {
  'context-budget': fixContextBudget,
  'section-ordering': fixSectionOrdering,
  'readability': fixReadability,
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

  // Parse sections by heading, ignoring headings inside fenced code blocks
  const fenced = fencedLineMask(lines);
  const sections = [];
  let currentSection = null;

  for (let i = 0; i < lines.length; i++) {
    const headingMatch = fenced[i] ? null : lines[i].match(/^(#{1,3})\s+(.+)/);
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
  const usedSlugs = new Set();
  let newLines = [...lines];

  for (const section of sortedByLine) {
    const sectionLines = lines.slice(section.startLine, section.endLine + 1);
    const sectionContent = sectionLines.join('\n');
    const baseSlug = section.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'section';

    // De-duplicate slugs so colliding section titles never overwrite each
    // other's extracted file (which would silently lose content)
    let slug = baseSlug;
    let suffix = 2;
    while (usedSlugs.has(slug)) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }
    usedSlugs.add(slug);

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

/**
 * Canonical section order matching the section-ordering rule.
 */
const CANONICAL_ORDER = [
  { pattern: /^(#{1,3})\s*(validation|commands?|build|test)\b/i, rank: 1 },
  { pattern: /^(#{1,3})\s*(architecture|structure|overview|layout)/i, rank: 2 },
  { pattern: /^(#{1,3})\s*(code\s+standards?|standards?|style|conventions?)/i, rank: 3 },
  { pattern: /^(#{1,3})\s*(rule\s+module|adding\s+new)/i, rank: 3 },
  { pattern: /^(#{1,3})\s*(error\s+handling|errors?)/i, rank: 4 },
  { pattern: /^(#{1,3})\s*(security|secrets?|credentials?)/i, rank: 5 },
  { pattern: /^(#{1,3})\s*(testing|tests?)/i, rank: 6 },
];

/**
 * Reorders level-2 sections to match canonical order.
 * Sections not matching a canonical pattern are left in place after the
 * recognized sections.
 */
function fixSectionOrdering(content) {
  const lines = content.split('\n');

  // Parse all level-2 sections with their content; headings inside fenced
  // code blocks are content, not section boundaries
  const fenced = fencedLineMask(lines);
  const sections = [];
  let currentSection = null;
  let preamble = [];
  let foundFirst = false;

  for (let i = 0; i < lines.length; i++) {
    const headingMatch = fenced[i] ? null : lines[i].match(/^(#{1,2})\s+(.+)/);
    if (headingMatch && headingMatch[1].length <= 2) {
      if (!foundFirst && headingMatch[1].length === 2) {
        foundFirst = true;
      }
      if (currentSection) {
        sections.push(currentSection);
      }
      if (!foundFirst) {
        preamble.push(lines[i]);
        continue;
      }

      let rank = Infinity;
      for (const canon of CANONICAL_ORDER) {
        if (canon.pattern.test(lines[i])) {
          rank = canon.rank;
          break;
        }
      }

      currentSection = {
        heading: lines[i],
        level: headingMatch[1].length,
        rank,
        lines: [lines[i]],
      };
    } else if (!foundFirst) {
      preamble.push(lines[i]);
    } else if (currentSection) {
      currentSection.lines.push(lines[i]);
    } else {
      preamble.push(lines[i]);
    }
  }
  if (currentSection) sections.push(currentSection);

  // Check if already in order
  let alreadySorted = true;
  for (let i = 1; i < sections.length; i++) {
    if (sections[i].rank < sections[i - 1].rank) {
      alreadySorted = false;
      break;
    }
  }

  if (alreadySorted || sections.length < 2) {
    return { fixed: false, content, description: '' };
  }

  // Stable sort by rank
  const sorted = [...sections].sort((a, b) => a.rank - b.rank);

  // Rebuild content
  const newLines = [...preamble];
  for (const section of sorted) {
    newLines.push(...section.lines);
  }

  return {
    fixed: true,
    content: newLines.join('\n'),
    description: `Reordered ${sections.length} sections to canonical order (Commands > Architecture > Standards > Security > Testing)`,
  };
}

/**
 * Breaks overly long bullets (>200 chars) at clause boundaries.
 */
function fixReadability(content) {
  const lines = content.split('\n');
  const MAX_LENGTH = 200;
  const newLines = [];
  let fixed = false;

  // Skip fenced code blocks to avoid modifying code
  const fenced = fencedLineMask(lines);

  for (let i = 0; i < lines.length; i++) {
    if (fenced[i]) {
      newLines.push(lines[i]);
      continue;
    }

    const bulletMatch = lines[i].match(/^(\s*[-*+]\s+)(.+)/);
    if (!bulletMatch || bulletMatch[2].length <= MAX_LENGTH) {
      newLines.push(lines[i]);
      continue;
    }

    const prefix = bulletMatch[1];
    const text = bulletMatch[2];

    // Split at clause boundaries (semicolons) that are NOT inside an inline
    // code span, so a documented `cmd; other` stays intact.
    const clauses = splitOutsideInlineCode(text).filter((c) => c.trim().length > 0);

    if (clauses.length >= 2) {
      // Turn each clause into a separate bullet
      for (let j = 0; j < clauses.length; j++) {
        const clause = clauses[j].trim();
        newLines.push(prefix + clause);
      }
      fixed = true;
    } else {
      // Try splitting at sentence boundaries
      const sentences = text.split(/(?<=[.!])\s+/).filter((s) => s.trim().length > 0);
      if (sentences.length >= 2) {
        for (const sentence of sentences) {
          newLines.push(prefix + sentence.trim());
        }
        fixed = true;
      } else {
        newLines.push(lines[i]);
      }
    }
  }

  return {
    fixed,
    content: newLines.join('\n'),
    description: 'Split overly long bullets (>200 chars) at clause boundaries',
  };
}

// Splits on "; " but never inside an inline code span, so a documented
// command like `git add -A; git commit` is not torn apart.
function splitOutsideInlineCode(text) {
  const parts = [];
  let current = '';
  let inCode = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '`') inCode = !inCode;
    if (!inCode && ch === ';' && /\s/.test(text[i + 1] || '')) {
      parts.push(current);
      current = '';
      while (i + 1 < text.length && /\s/.test(text[i + 1])) i++;
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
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

  // Rewrite line by line so commands inside fenced code blocks survive intact
  const lines = content.split('\n');
  const fenced = fencedLineMask(lines);
  let fixed = false;
  const newLines = lines.map((line, i) => {
    if (fenced[i]) return line;
    let result = line;
    for (const { pattern, replacement } of patterns) {
      const before = result;
      result = result.replace(pattern, replacement);
      if (result !== before) fixed = true;
    }
    return result;
  });

  return {
    fixed,
    content: newLines.join('\n'),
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
  const fenced = fencedLineMask(lines);
  const newLines = [...lines];

  for (const bullet of bullets) {
    const isNegative = NEGATIVE_PATTERNS.some((p) => p.test(bullet.text));
    if (!isNegative) continue;
    const hasPositive = POSITIVE_SIGNALS.some((p) => p.test(bullet.text));
    if (hasPositive) continue;

    // Add "; instead, <guidance>" stub to the line (never inside a code fence)
    const lineIdx = bullet.lineNumber - 1;
    if (fenced[lineIdx]) continue;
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
  const fenced = fencedLineMask(lines);
  let fixed = false;

  for (let i = 0; i < lines.length; i++) {
    const match = fenced[i] ? null : lines[i].match(/^(\s*[-*+]\s+)(.+)/);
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
  const fenced = fencedLineMask(lines);
  const newLines = lines.map((line, i) => {
    if (fenced[i]) return line;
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
