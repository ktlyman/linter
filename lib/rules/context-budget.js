'use strict';

const { getPrimaryFileLabel } = require('../rule-utils');

module.exports = {
  name: 'context-budget',
  description: 'Primary instruction file should be ~150 lines or fewer; scoped rule files ~80 lines or fewer',
  severity: 'error',
  maxPoints: 10,

  check(context) {
    const fileLabel = getPrimaryFileLabel(context);
    const details = [];
    let passed = true;
    let score = 10;

    if (!context.claudeMd) {
      return {
        passed: false,
        score: 0,
        message: 'No agent instruction file found',
        details: ['No supported agent instruction file exists in the repository root'],
      };
    }

    const lineCount = context.claudeMd.lineCount;

    if (lineCount > 200) {
      passed = false;
      score = 0;
      details.push(`${fileLabel} is ${lineCount} lines (exceeds 200-line hard limit) [line 1-${lineCount}]`);
    } else if (lineCount > 150) {
      passed = true;
      score = 5;
      details.push(`${fileLabel} is ${lineCount} lines (warning: exceeds 150-line soft limit) [line 1-${lineCount}]`);
    } else {
      details.push(`${fileLabel} is ${lineCount} lines (within 150-line budget)`);
    }

    // Check scoped rule files
    for (const ruleFile of context.ruleFiles) {
      if (ruleFile.lineCount > 80) {
        passed = false;
        score = Math.max(0, score - 3);
        details.push(
          `${ruleFile.relativePath} is ${ruleFile.lineCount} lines (exceeds 80-line limit) [line 1-${ruleFile.lineCount}]`
        );
      }
    }

    return { passed, score, message: passed ? 'Context budget OK' : 'Context budget exceeded', details };
  },
};
