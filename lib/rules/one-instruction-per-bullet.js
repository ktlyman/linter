'use strict';

const { extractBullets } = require('../parser');
const { detail } = require('../rule-utils');

// Action verbs commonly used in instructions
const ACTION_VERB = /\b(use|run|add|create|delete|remove|update|set|configure|ensure|check|verify|include|exclude|avoid|prefer|keep|maintain|write|read|install|deploy|commit|push|pull|test|lint|format|build|import|export|call|return|throw|handle|validate|sanitize|escape|encode|decode|parse|serialize|send|fetch|request|execute|invoke|apply|merge|rebase|squash|cherry-pick)\b/i;

// A prohibition followed by an "instead" remedy is ONE instruction, not two.
// positive-negative-examples explicitly recommends this shape ("Do not use X.
// Instead, use Y."), so the remedy sentence must not count against the bullet.
const NEGATION = /\b(do\s+not|don['']t|never|must\s+not|shall\s+not|should\s+not|avoid)\b/i;
const REMEDY = /\binstead\b/i;

function countInstructions(sentences) {
  let count = 0;
  let previousWasNegation = false;

  for (const sentence of sentences) {
    const isRemedy = REMEDY.test(sentence);
    if (ACTION_VERB.test(sentence) && !(isRemedy && previousWasNegation)) {
      count++;
    }
    previousWasNegation = NEGATION.test(sentence);
  }

  return count;
}

module.exports = {
  name: 'one-instruction-per-bullet',
  description: 'Each bullet point should contain a single instruction, not multiple crammed together',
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
    const violations = [];

    for (const bullet of bullets) {
      // Split on sentence boundaries
      const sentences = bullet.text
        .split(/(?<=[.!])\s+/)
        .filter((s) => s.trim().length > 0);

      if (sentences.length < 2) continue;

      // Count sentences with action verbs (negation + "instead" remedy = one)
      const actionCount = countInstructions(sentences);

      if (actionCount >= 2) {
        violations.push({
          lineNumber: bullet.lineNumber,
          text: bullet.text,
          actionCount,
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
      (v) => detail(context.claudeMd, v.lineNumber, `Bullet has ${v.actionCount} instructions`, v.text)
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
