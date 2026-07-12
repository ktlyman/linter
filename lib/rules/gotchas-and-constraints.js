'use strict';

const fs = require('fs');
const path = require('path');
const { getCodeBlockLines } = require('../parser');

const GOTCHA_HEADING_PATTERNS = [
  /^#+\s*(gotchas?|known\s+(issues?|constraints?|limitations?|bugs?|problems?))/i,
  /^#+\s*(caveats?|pitfalls?|foot-?guns?|traps?)/i,
  /^#+\s*(hard-?won\s+lessons?|lessons?\s+learned|agent\s+lessons?)/i,
  /^#+\s*(important\s+notes?|watch\s+out|heads?\s+up)/i,
];

const GOTCHA_CONTENT_PATTERNS = [
  { pattern: /\bMUST NOT\b.*\bbecause\b/i, label: 'constraint with reason' },
  { pattern: /\bNEVER\b.*\bbecause\b/i, label: 'prohibition with reason' },
  { pattern: /\bDO NOT\b.*\b(breaks?|causes?|results?\s+in|leads?\s+to)\b/i, label: 'prohibition with consequence' },
  { pattern: /\b(careful|beware|note\s+that|watch\s+out|warning)\b.*\b(will|does|can|might)\b/i, label: 'warning about behavior' },
  { pattern: /\b(workaround|work-?around)\b/i, label: 'documented workaround' },
  { pattern: /\b(known\s+(issue|bug|limitation|problem))\b/i, label: 'known issue' },
  { pattern: /\bbreaks?\s+(on|when|if|with)\b/i, label: 'breakage condition' },
  { pattern: /\bdoes\s+not\s+(mean|imply|indicate)\b/i, label: 'clarification of meaning' },
];

const SUPPLEMENTARY_FILES = [
  '.claude/agent-lessons.md',
  '.claude/lessons.md',
];

module.exports = {
  name: 'gotchas-and-constraints',
  description: 'Check for documented project-specific gotchas, known constraints, or hard-won lessons',
  severity: 'info',
  maxPoints: 5,

  check(context) {
    if (!context.claudeMd || typeof context.claudeMd.content !== 'string') {
      return { passed: false, score: 0, message: 'No agent instruction file found', details: [] };
    }

    const lines = context.claudeMd.lines;
    const codeLines = getCodeBlockLines(context.claudeMd.content);
    const found = [];
    let hasHeading = false;

    // Check for supplementary files on disk
    let hasSupplementaryFile = false;
    for (const relPath of SUPPLEMENTARY_FILES) {
      const fullPath = path.join(context.repoPath, relPath);
      try {
        if (fs.existsSync(fullPath)) {
          hasSupplementaryFile = true;
          found.push({ lineNumber: 0, label: 'supplementary file', text: relPath });
        }
      } catch (_) {
        // ignore
      }
    }

    // Check rule files for gotcha/constraint content
    for (const rf of (context.ruleFiles || [])) {
      const name = (rf.name || rf.relativePath || '').toLowerCase();
      if (/gotcha|constraint|lesson|caveat|pitfall|known.issue/.test(name)) {
        hasSupplementaryFile = true;
        found.push({ lineNumber: 0, label: 'rule file', text: rf.relativePath || rf.name });
      }
    }

    // Scan the primary instruction file for headings and inline content
    for (let i = 0; i < lines.length; i++) {
      if (codeLines.has(i)) continue;
      const line = lines[i];

      for (const pattern of GOTCHA_HEADING_PATTERNS) {
        if (pattern.test(line)) {
          hasHeading = true;
          found.push({ lineNumber: i + 1, label: 'section heading', text: line.trim() });
          break;
        }
      }

      for (const { pattern, label } of GOTCHA_CONTENT_PATTERNS) {
        if (pattern.test(line)) {
          found.push({ lineNumber: i + 1, label, text: line.trim() });
          break; // One match per line
        }
      }
    }

    if (found.length === 0) {
      return {
        passed: false,
        score: 0,
        message: 'No gotchas, known constraints, or hard-won lessons documented',
        details: ['Consider documenting project-specific gotchas, known constraints, or lessons learned to prevent repeated mistakes'],
      };
    }

    const details = found.map((f) =>
      f.lineNumber === 0
        ? `Found ${f.label}: ${f.text}`
        : `[line ${f.lineNumber}] ${f.label}: "${truncate(f.text, 70)}"`
    );

    const uniqueLabels = new Set(found.map((f) => f.label));
    let score;

    if (hasHeading || hasSupplementaryFile) {
      score = 5;
    } else if (uniqueLabels.size >= 3) {
      score = 3;
    } else {
      score = 1;
    }

    return {
      passed: true,
      score,
      message: `Found ${uniqueLabels.size} gotcha/constraint topic(s)`,
      details,
    };
  },
};

function truncate(str, len) {
  return str.length > len ? str.substring(0, len) + '...' : str;
}
