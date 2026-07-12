'use strict';

const { getPrimaryFileLabel } = require('../rule-utils');
const { getCodeBlockLines } = require('../parser');

const ERROR_HEADING_PATTERNS = [
  /^#+\s*(error\s+handling|error\s+patterns?|exception\s+handling|fault\s+tolerance)/i,
  /^#+\s*(failure\s+handling|failure\s+modes?|error\s+recovery)/i,
];

const ERROR_CONTENT_PATTERNS = [
  { pattern: /\b(graceful(ly)?\s+(degrad|fail))/i, label: 'graceful degradation' },
  { pattern: /\bnon-fatal\b/i, label: 'non-fatal errors' },
  { pattern: /\bsilent\s+(catch|fail|error)/i, label: 'silent error handling' },
  { pattern: /\b(error\s+boundar(y|ies))\b/i, label: 'error boundaries' },
  { pattern: /\b(retry|retries|back-?off)\b/i, label: 'retry logic' },
  { pattern: /\b(fallback|fail-?over)\b/i, label: 'fallback behavior' },
  { pattern: /\b(MUST|SHOULD|MUST NOT|NEVER)\b.*\b(error|exception|fail|catch|throw|raise)\b/i, label: 'error handling rule' },
  { pattern: /\btry[/-]catch\b/i, label: 'try/catch guidance' },
  { pattern: /\b(unhandled|uncaught)\s+(exception|error|rejection)/i, label: 'unhandled error guidance' },
];

module.exports = {
  name: 'error-handling-guidance',
  description: 'Check for documented error handling patterns and exception conventions',
  severity: 'info',
  maxPoints: 5,

  check(context) {
    const fileLabel = getPrimaryFileLabel(context);
    if (!context.claudeMd || typeof context.claudeMd.content !== 'string') {
      return { passed: false, score: 0, message: 'No agent instruction file found', details: [] };
    }

    const lines = context.claudeMd.lines;
    const codeLines = getCodeBlockLines(context.claudeMd.content);
    const found = [];
    let hasHeading = false;

    for (let i = 0; i < lines.length; i++) {
      if (codeLines.has(i)) continue;
      const line = lines[i];

      // Check headings
      for (const pattern of ERROR_HEADING_PATTERNS) {
        if (pattern.test(line)) {
          hasHeading = true;
          found.push({ lineNumber: i + 1, label: 'section heading', text: line.trim() });
          break;
        }
      }

      // Check inline content
      for (const { pattern, label } of ERROR_CONTENT_PATTERNS) {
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
        message: `No error handling guidance found in ${fileLabel}`,
        details: ['Consider adding error handling patterns (graceful degradation, retry logic, exception conventions)'],
      };
    }

    const details = found.map(
      (f) => `[line ${f.lineNumber}] Mentions ${f.label}: "${truncate(f.text, 70)}"`
    );

    const uniqueLabels = new Set(found.map((f) => f.label));
    let score;

    if (hasHeading) {
      score = 5;
    } else if (uniqueLabels.size >= 3) {
      score = 3;
    } else {
      score = 1;
    }

    return {
      passed: true,
      score,
      message: `Found ${uniqueLabels.size} error handling topic(s)`,
      details,
    };
  },
};

function truncate(str, len) {
  return str.length > len ? str.substring(0, len) + '...' : str;
}
