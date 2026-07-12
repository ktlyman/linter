'use strict';

const { extractBullets } = require('../parser');

// Action verbs commonly used in instructions
const ACTION_VERB = /\b(use|run|add|create|delete|remove|update|set|configure|ensure|check|verify|include|exclude|avoid|prefer|keep|maintain|write|read|install|deploy|commit|push|pull|test|lint|format|build|import|export|call|return|throw|handle|validate|sanitize|escape|encode|decode|parse|serialize|send|fetch|request|execute|invoke|apply|merge|rebase|squash|cherry-pick)\b/i;

module.exports = {
  name: 'one-instruction-per-bullet',
  description: 'Each bullet point should contain a single instruction, not multiple crammed together',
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
    const violations = [];

    for (const bullet of bullets) {
      // Split on sentence boundaries
      const sentences = bullet.text
        .split(/(?<=[.!])\s+/)
        .filter((s) => s.trim().length > 0);

      if (sentences.length < 2) continue;

      // Count sentences with action verbs
      const actionSentences = sentences.filter((s) => ACTION_VERB.test(s));

      if (actionSentences.length >= 2) {
        violations.push({
          lineNumber: bullet.lineNumber,
          text: bullet.text,
          actionCount: actionSentences.length,
        });
      }
    }

    if (violations.length === 0) {
      return {
        passed: true,
        score: 10,
        message: 'All bullets contain single instructions',
        details: ['No multi-instruction bullets detected'],
      };
    }

    const details = violations.map(
      (v) =>
        `[line ${v.lineNumber}] Bullet has ${v.actionCount} instructions: "${truncate(v.text, 80)}"`
    );

    const score = Math.max(0, 10 - violations.length * 2);

    return {
      passed: false,
      score,
      message: `Found ${violations.length} bullet(s) with multiple instructions`,
      details,
    };
  },
};

function truncate(str, len) {
  return str.length > len ? str.substring(0, len) + '...' : str;
}
