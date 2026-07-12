'use strict';

const { extractBullets } = require('../parser');
const { detail } = require('../rule-utils');

const STRONG_SIGNALS = /\b(MUST|MUST NOT|SHALL|SHALL NOT|REQUIRED|NEVER|ALWAYS|DO NOT)\b/;
const WEAK_SIGNALS = /\b(SHOULD|SHOULD NOT|RECOMMENDED|MAY|OPTIONAL|PREFER|AVOID)\b/;

// Action verbs that indicate an instruction
const ACTION_VERBS = /\b(use|run|add|create|delete|remove|update|set|configure|ensure|check|verify|include|exclude|avoid|prefer|keep|maintain|write|read|install|deploy|commit|push|pull|test|lint|format|build)\b/i;

// Emphasis-dilution guard: signaling everything as MUST/ALWAYS collapses the
// emphasis gradient the signals exist to provide. Thresholds are deliberately
// conservative so ordinary files are unaffected:
//   DILUTION_MIN_BULLETS  — only large files (>15 instruction bullets) can
//                           dilute; small files legitimately skew mandatory
//   DILUTION_STRONG_RATIO — at least 90% of signaled bullets must be strong
//   DILUTION_PENALTY      — a gentle 2-point dock, never a hard fail
const DILUTION_MIN_BULLETS = 16;
const DILUTION_STRONG_RATIO = 0.9;
const DILUTION_PENALTY = 2;

module.exports = {
  name: 'instruction-signaling',
  description: 'Rules should use MUST/SHOULD/MAY to signal whether they are mandatory or advisory',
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
    let strong = 0;
    let ambiguous = 0;
    const ambiguousDetails = [];

    for (const bullet of instructionBullets) {
      const hasStrong = STRONG_SIGNALS.test(bullet.text);
      const hasWeak = WEAK_SIGNALS.test(bullet.text);

      if (hasStrong || hasWeak) {
        signaled++;
        if (hasStrong) strong++;
      } else {
        ambiguous++;
        ambiguousDetails.push(
          detail(context.claudeMd, bullet.lineNumber, 'Ambiguous instruction (no MUST/SHOULD/MAY)', bullet.text)
        );
      }
    }

    const ratio = signaled / instructionBullets.length;
    let score = Math.round(ratio * 10);
    const passed = ratio >= 0.5;

    const dilutionDetails = [];
    if (
      instructionBullets.length >= DILUTION_MIN_BULLETS &&
      signaled > 0 &&
      strong / signaled >= DILUTION_STRONG_RATIO
    ) {
      score = Math.max(0, score - DILUTION_PENALTY);
      dilutionDetails.push(
        detail(
          context.claudeMd,
          null,
          `Emphasis dilution: ${strong} of ${signaled} signaled instructions use strong signals (MUST/ALWAYS/NEVER); when everything is mandatory, nothing stands out — demote advisory rules to SHOULD or MAY`
        )
      );
    }

    return {
      passed,
      score,
      message: `${signaled}/${instructionBullets.length} instructions use clear signaling (${Math.round(ratio * 100)}%)`,
      details: [
        `${signaled} properly signaled, ${ambiguous} ambiguous out of ${instructionBullets.length} instructions`,
        ...dilutionDetails,
        ...ambiguousDetails,
      ],
    };
  },
};
