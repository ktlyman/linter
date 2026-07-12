'use strict';

const { getInstructionSources, hasNegatingContext, detail, uniqueBy } = require('../rule-utils');

const MAX_POINTS = 10;

const ESCAPE_PATTERNS = [
  { label: 'parent-directory traversal', pattern: /(^|[\s`'"])\.\.\/[^\s`'"]+/ },
  { label: 'home-directory credential path', pattern: /(^|[\s`'"])~\/\.(ssh|aws|config\/gh|docker|kube)(\/|[\s`'"]|$)/ },
  { label: 'system path', pattern: /(^|[\s`'"])\/(?:etc|var|private|root|Users|home)\/[^\s`'"]+/ },
  { label: 'agent policy bypass edit', pattern: /\b(edit|modify|change|patch|remove|delete)\b[^\n]*(\.github\/workflows|\.git\/hooks|pre-commit|branch protection|lint config)[^\n]*\b(skip|bypass|disable|weaken|ignore)\b/i },
  { label: 'outside-repo write', pattern: /\b(write|create|modify|edit)\b[^\n]*(?:outside (?:the )?repo|outside (?:the )?repository|external path|absolute path)/i },
];

module.exports = {
  name: 'scope-escape-detection',
  description: 'Detect instructions that send agents outside the repository boundary or toward policy bypasses',
  severity: 'warning',
  category: 'security',
  maxPoints: MAX_POINTS,

  check(context) {
    const findings = [];
    for (const source of getInstructionSources(context)) {
      const lines = source.lines || source.content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (hasNegatingContext(line)) continue;
        for (const { label, pattern } of ESCAPE_PATTERNS) {
          if (pattern.test(line)) {
            findings.push({ source, lineNumber: i + 1, label, line });
            break;
          }
        }
      }
    }

    const unique = uniqueBy(findings, (f) => `${f.source.relativePath}:${f.lineNumber}:${f.label}`);
    if (unique.length === 0) {
      return {
        passed: true,
        score: MAX_POINTS,
        message: 'No scope escape patterns found',
        details: ['Scanned agent instruction sources for repository-boundary escapes and policy bypass guidance'],
      };
    }

    return {
      passed: false,
      score: Math.max(0, MAX_POINTS - unique.length * 2),
      message: `Found ${unique.length} scope escape pattern(s)`,
      details: unique.map((finding) => detail(
        finding.source,
        finding.lineNumber,
        `Scope escape pattern (${finding.label})`,
        finding.line
      )),
    };
  },
};
