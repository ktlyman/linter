'use strict';

const STALENESS_PATTERNS = [
  { pattern: /\bTODO\b/, label: 'TODO' },
  { pattern: /\bFIXME\b/, label: 'FIXME' },
  { pattern: /\bHACK\b/, label: 'HACK' },
  { pattern: /\bXXX\b/, label: 'XXX' },
  { pattern: /\bTBD\b/, label: 'TBD' },
  { pattern: /\bplaceholder\b/i, label: 'placeholder' },
  { pattern: /\bcoming\s+soon\b/i, label: 'coming soon' },
  { pattern: /\bwork\s+in\s+progress\b/i, label: 'work in progress' },
  { pattern: /\bWIP\b/, label: 'WIP' },
  { pattern: /\bfill\s+(this\s+)?in\b/i, label: 'fill in' },
  { pattern: /\bupdate\s+this\b/i, label: 'update this' },
  { pattern: /\breplace\s+this\b/i, label: 'replace this' },
];

module.exports = {
  name: 'staleness-signals',
  description: 'Flag TODOs, FIXMEs, or placeholder text in instruction and rule files',
  severity: 'warning',
  maxPoints: 5,

  check(context) {
    const allFiles = [];

    if (context.claudeMd) {
      allFiles.push(context.claudeMd);
    }

    for (const rf of context.ruleFiles) {
      allFiles.push(rf);
    }

    if (allFiles.length === 0) {
      return {
        passed: false,
        score: 0,
        message: 'No files to check',
        details: [],
      };
    }

    const findings = [];

    for (const file of allFiles) {
      for (let i = 0; i < file.lines.length; i++) {
        const line = file.lines[i];
        for (const { pattern, label } of STALENESS_PATTERNS) {
          if (pattern.test(line)) {
            findings.push({
              file: file.relativePath,
              lineNumber: i + 1,
              label,
              text: line.trim(),
            });
            break; // One finding per line
          }
        }
      }
    }

    if (findings.length === 0) {
      return {
        passed: true,
        score: 5,
        message: 'No staleness signals found',
        details: ['No TODOs, FIXMEs, or placeholder text detected'],
      };
    }

    const details = findings.map(
      (f) => `[${f.file}:${f.lineNumber}] Found "${f.label}": "${truncate(f.text, 70)}"`
    );

    const score = Math.max(0, 5 - findings.length);

    return {
      passed: false,
      score,
      message: `Found ${findings.length} staleness signal(s)`,
      details,
    };
  },
};

function truncate(str, len) {
  return str.length > len ? str.substring(0, len) + '...' : str;
}
