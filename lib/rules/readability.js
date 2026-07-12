'use strict';

const { extractBullets, getCodeBlockLines } = require('../parser');
const { detail } = require('../rule-utils');

const MAX_BULLET_LENGTH = 200;
const MAX_NESTING_DEPTH = 3;
const MAX_LINES_WITHOUT_HEADING = 30;

module.exports = {
  name: 'readability',
  description: 'Flag overly long bullets, deep nesting, and walls of text without headings',
  severity: 'info',
  maxPoints: 5,

  check(context) {
    if (!context.claudeMd || typeof context.claudeMd.content !== 'string') {
      return { passed: false, score: 0, message: 'No agent instruction file found', details: [] };
    }

    const issues = [];
    const lines = context.claudeMd.lines;
    const codeLines = getCodeBlockLines(context.claudeMd.content);

    // Check bullet length
    const bullets = extractBullets(context.claudeMd.content);
    for (const bullet of bullets) {
      if (bullet.text.length > MAX_BULLET_LENGTH) {
        issues.push({
          lineNumber: bullet.lineNumber,
          type: 'long-bullet',
          message: `Bullet is ${bullet.text.length} chars (max ${MAX_BULLET_LENGTH})`,
        });
      }
    }

    // Check nesting depth
    for (let i = 0; i < lines.length; i++) {
      if (codeLines.has(i)) continue;
      const match = lines[i].match(/^(\s*)[-*+]\s/);
      if (match) {
        const indent = match[1].length;
        const depth = Math.floor(indent / 2) + 1;
        if (depth > MAX_NESTING_DEPTH) {
          issues.push({
            lineNumber: i + 1,
            type: 'deep-nesting',
            message: `Bullet nested ${depth} levels deep (max ${MAX_NESTING_DEPTH})`,
          });
        }
      }
    }

    // Check for long stretches without headings
    let linesSinceHeading = 0;
    for (let i = 0; i < lines.length; i++) {
      if (codeLines.has(i)) continue;
      if (lines[i].match(/^#+\s/)) {
        linesSinceHeading = 0;
        continue;
      }
      if (lines[i].trim().length > 0) {
        linesSinceHeading++;
        if (linesSinceHeading === MAX_LINES_WITHOUT_HEADING) {
          issues.push({
            lineNumber: i + 1,
            type: 'wall-of-text',
            message: `${MAX_LINES_WITHOUT_HEADING}+ content lines without a heading`,
          });
        }
      }
    }

    if (issues.length === 0) {
      return {
        passed: true,
        score: 5,
        message: 'Readability checks pass',
        details: ['No overly long bullets, deep nesting, or text walls detected'],
      };
    }

    const details = issues.map(
      (i) => detail(context.claudeMd, i.lineNumber, i.message)
    );

    return {
      passed: false,
      score: Math.max(0, 5 - issues.length),
      message: `Found ${issues.length} readability issue(s)`,
      details,
    };
  },
};
