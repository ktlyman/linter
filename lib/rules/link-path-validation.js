'use strict';

const fs = require('fs');
const { getCodeBlockLines } = require('../parser');
const { resolveInsideRepo } = require('../path-utils');

const PATH_PATTERNS = [
  /`([^`]+\.[a-zA-Z]{1,10})`/g,
  /`([^`]+\/)`/g,
  /`(\.\/[^`]+)`/g,
  /`(src\/[^`]+)`/g,
  /`(lib\/[^`]+)`/g,
  /`(test\/[^`]+)`/g,
  /`(tests\/[^`]+)`/g,
];

const SKIP_PATTERNS = [
  /^\$/, /^</, /^http/, /^npm\s/, /^npx\s/, /^node\s/, /^cargo\s/, /^go\s/,
  /^python\s/, /^pip\s/, /^make\s/, /^git\s/, /^\*/, /^{/, /^\[/,
  /^pytest/, /^eslint/, /^prettier/, /^tsc/, /^ruff/, /^jest/, /^vitest/,
];

module.exports = {
  name: 'link-path-validation',
  description: 'Verify that file/directory paths mentioned in the primary instruction file exist inside the repo',
  severity: 'warning',
  maxPoints: 5,

  check(context) {
    if (!context.claudeMd) {
      return { passed: false, score: 0, message: 'No agent instruction file found', details: [] };
    }

    const lines = context.claudeMd.lines;
    const codeLines = getCodeBlockLines(context.claudeMd.content);
    const broken = [];
    const valid = [];

    for (let i = 0; i < lines.length; i++) {
      if (codeLines.has(i)) continue;
      const line = lines[i];

      for (const pattern of PATH_PATTERNS) {
        pattern.lastIndex = 0;
        let match;
        while ((match = pattern.exec(line)) !== null) {
          const ref = match[1].replace(/\/$/, '');
          if (SKIP_PATTERNS.some((p) => p.test(ref))) continue;
          if (ref.length < 2 || ref.includes(' ') && !ref.startsWith('./')) continue;
          if (!ref.includes('/') && !ref.includes('.')) continue;

          const resolved = resolveInsideRepo(context.repoPath, ref);
          if (!resolved) {
            broken.push({ lineNumber: i + 1, ref, reason: 'escapes repository root' });
            continue;
          }

          if (fs.existsSync(resolved)) {
            valid.push({ lineNumber: i + 1, ref });
          } else {
            broken.push({ lineNumber: i + 1, ref });
          }
        }
      }
    }

    if (broken.length === 0) {
      const details = valid.length > 0
        ? [`All ${valid.length} referenced path(s) exist`]
        : ['No file/directory references found to validate'];
      return { passed: true, score: 5, message: 'All referenced paths are valid', details };
    }

    const details = broken.map((b) => {
      if (b.reason) {
        return `[line ${b.lineNumber}] Path ${b.reason}: "${b.ref}"`;
      }
      return `[line ${b.lineNumber}] Path not found: "${b.ref}"`;
    });

    return {
      passed: false,
      score: Math.max(0, 5 - broken.length),
      message: `Found ${broken.length} broken path reference(s)`,
      details,
    };
  },
};
