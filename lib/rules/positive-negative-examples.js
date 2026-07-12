'use strict';

const { extractBullets } = require('../parser');

const NEGATIVE_PATTERNS = [
  /\bDO NOT\b/,
  /\bNEVER\b/,
  /\bMUST NOT\b/,
  /\bSHALL NOT\b/,
  /\bSHOULD NOT\b/,
  /\bdon['']t\b/i,
  /\bavoid\b/i,
  /\bdo not\b/i,
  /\bforbidden\b/i,
  /\bprohibited\b/i,
];

const POSITIVE_SIGNALS = [
  /\binstead\b/i,
  /\buse\s+\S+\s+instead\b/i,
  /\bprefer\b/i,
  /\brather\b/i,
  /\buse\b.*\binstead\b/i,
  /\breplace\s+with\b/i,
  /\bdo\s+this\b/i,
  /\bcorrect\b/i,
  /\bexample\b/i,
  /\bgood\b.*:/i,
  /\bbad\b.*:/i,
];

module.exports = {
  name: 'positive-negative-examples',
  description: 'Rules that prohibit something should also provide guidance on what TO do instead',
  severity: 'warning',
  maxPoints: 10,

  check(context) {
    if (!context.claudeMd || typeof context.claudeMd.content !== 'string') {
      return {
        passed: false,
        score: 0,
        message: 'No agent instruction file found',
        details: [],
      };
    }

    const bullets = extractBullets(context.claudeMd.content);
    const negativeOnly = [];
    let negativeCount = 0;

    for (const bullet of bullets) {
      const isNegative = NEGATIVE_PATTERNS.some((p) => p.test(bullet.text));
      if (!isNegative) continue;

      negativeCount++;
      const hasPositive = POSITIVE_SIGNALS.some((p) => p.test(bullet.text));

      if (!hasPositive) {
        // Check the next few lines for positive guidance (context)
        const lineIdx = bullet.lineNumber - 1;
        const lines = context.claudeMd.lines;
        let foundNearby = false;
        for (let j = lineIdx + 1; j < Math.min(lineIdx + 4, lines.length); j++) {
          if (POSITIVE_SIGNALS.some((p) => p.test(lines[j]))) {
            foundNearby = true;
            break;
          }
        }

        if (!foundNearby) {
          negativeOnly.push(bullet);
        }
      }
    }

    if (negativeCount === 0) {
      return {
        passed: true,
        score: 10,
        message: 'No prohibitive rules found to check',
        details: ['No negative-constraint bullets detected'],
      };
    }

    if (negativeOnly.length === 0) {
      return {
        passed: true,
        score: 10,
        message: 'All prohibitive rules include positive guidance',
        details: [`${negativeCount} prohibitive rule(s) all provide "instead" guidance`],
      };
    }

    const details = negativeOnly.map(
      (b) =>
        `[line ${b.lineNumber}] Negative-only rule (no "instead" guidance): "${truncate(b.text, 80)}"`
    );

    const ratio = negativeOnly.length / negativeCount;
    const score = Math.round((1 - ratio) * 10);

    return {
      passed: false,
      score,
      message: `${negativeOnly.length}/${negativeCount} prohibitive rule(s) lack positive guidance`,
      details,
    };
  },
};

function truncate(str, len) {
  return str.length > len ? str.substring(0, len) + '...' : str;
}
