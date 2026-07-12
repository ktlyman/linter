'use strict';

const { detail, fencedLineMask } = require('../rule-utils');

const CANONICAL_ORDER = [
  { pattern: /^#+\s*(validation|commands?|build|test)\b/i, label: 'Validation Commands', rank: 1 },
  { pattern: /^#+\s*(architecture|structure|overview|layout)/i, label: 'Architecture', rank: 2 },
  { pattern: /^#+\s*(code\s+standards?|standards?|style|conventions?)/i, label: 'Code Standards', rank: 3 },
  { pattern: /^#+\s*(error\s+handling|errors?)/i, label: 'Error Handling', rank: 4 },
  { pattern: /^#+\s*(security|secrets?|credentials?)/i, label: 'Security', rank: 5 },
  { pattern: /^#+\s*(testing|tests?)/i, label: 'Testing', rank: 6 },
];

module.exports = {
  name: 'section-ordering',
  description: 'Instruction file sections should follow a canonical order (Commands > Architecture > Standards > Security)',
  severity: 'info',
  maxPoints: 5,

  check(context) {
    if (!context.claudeMd) {
      return { passed: false, score: 0, message: 'No agent instruction file found', details: [] };
    }

    const lines = context.claudeMd.lines;
    // Lines inside fenced code blocks are never headings (a bash comment
    // like "# build first" would otherwise match the heading patterns)
    const fenced = fencedLineMask(lines);
    const foundSections = [];

    for (let i = 0; i < lines.length; i++) {
      if (fenced[i]) continue;
      const line = lines[i];
      if (!line.match(/^#+\s/)) continue;

      for (const { pattern, label, rank } of CANONICAL_ORDER) {
        if (pattern.test(line)) {
          foundSections.push({ lineNumber: i + 1, label, rank, heading: line.trim() });
          break;
        }
      }
    }

    if (foundSections.length < 2) {
      return {
        passed: true,
        score: 5,
        message: foundSections.length === 0
          ? 'No recognized sections found (ordering check N/A)'
          : 'Only one recognized section found (ordering check N/A)',
        details: foundSections.map((s) => detail(context.claudeMd, s.lineNumber, s.label)),
      };
    }

    // Check if they're in order
    const outOfOrder = [];
    for (let i = 1; i < foundSections.length; i++) {
      if (foundSections[i].rank < foundSections[i - 1].rank) {
        outOfOrder.push({
          before: foundSections[i - 1],
          after: foundSections[i],
        });
      }
    }

    if (outOfOrder.length === 0) {
      return {
        passed: true,
        score: 5,
        message: `All ${foundSections.length} sections are in canonical order`,
        details: foundSections.map((s) => detail(context.claudeMd, s.lineNumber, s.label)),
      };
    }

    const details = outOfOrder.map((o) => detail(
      context.claudeMd,
      o.after.lineNumber,
      `"${o.after.label}" should appear before "${o.before.label}" [line ${o.before.lineNumber}]`,
      o.after.heading
    ));

    return {
      passed: false,
      score: Math.max(0, 5 - outOfOrder.length * 2),
      message: `${outOfOrder.length} section(s) out of canonical order`,
      details,
    };
  },
};
