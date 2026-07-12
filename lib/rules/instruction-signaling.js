'use strict';

const { extractBullets } = require('../parser');

const STRONG_SIGNALS = /\b(MUST|MUST NOT|SHALL|SHALL NOT|REQUIRED|NEVER|ALWAYS|DO NOT)\b/;
const WEAK_SIGNALS = /\b(SHOULD|SHOULD NOT|RECOMMENDED|MAY|OPTIONAL|PREFER|AVOID)\b/;

// Action verbs that indicate an instruction
const ACTION_VERBS = /\b(use|run|add|create|delete|remove|update|set|configure|ensure|check|verify|include|exclude|avoid|prefer|keep|maintain|write|read|install|deploy|commit|push|pull|test|lint|format|build)\b/i;

module.exports = {
  name: 'instruction-signaling',
  description: 'Rules should use MUST/SHOULD/MAY to signal whether they are mandatory or advisory',
  severity: 'warning',
  maxPoints: 10,

  check(context) {
    if (!context.claudeMd) {
      return {
        passed: false,
        score: 0,
        message: 'No agent instruction file found',
        details: [],
      };
    }

    const bullets = extractBullets(context.claudeMd.content);
    const instructionBullets = bullets.filter((b) => ACTION_VERBS.test(b.text));

    if (instructionBullets.length === 0) {
      return {
        passed: true,
        score: 10,
        message: 'No instruction bullets found to check',
        details: ['No action-verb bullets detected (this may indicate a non-standard format)'],
      };
    }

    let signaled = 0;
    let ambiguous = 0;
    const ambiguousDetails = [];

    for (const bullet of instructionBullets) {
      const hasStrong = STRONG_SIGNALS.test(bullet.text);
      const hasWeak = WEAK_SIGNALS.test(bullet.text);

      if (hasStrong || hasWeak) {
        signaled++;
      } else {
        ambiguous++;
        ambiguousDetails.push(
          `[line ${bullet.lineNumber}] Ambiguous instruction (no MUST/SHOULD/MAY): "${truncate(bullet.text, 80)}"`
        );
      }
    }

    const ratio = signaled / instructionBullets.length;
    const score = Math.round(ratio * 10);
    const passed = ratio >= 0.5;

    return {
      passed,
      score,
      message: `${signaled}/${instructionBullets.length} instructions use clear signaling (${Math.round(ratio * 100)}%)`,
      details: [
        `${signaled} properly signaled, ${ambiguous} ambiguous out of ${instructionBullets.length} instructions`,
        ...ambiguousDetails,
      ],
    };
  },
};

function truncate(str, len) {
  return str.length > len ? str.substring(0, len) + '...' : str;
}
