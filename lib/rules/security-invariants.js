'use strict';

const { getPrimaryFileLabel } = require('../rule-utils');

const SECURITY_PATTERNS = [
  { pattern: /\bsecret/i, label: 'secrets' },
  { pattern: /\benv\s*var/i, label: 'environment variables' },
  { pattern: /\bcredential/i, label: 'credentials' },
  { pattern: /(?:^|\s)\.env\b/, label: '.env files' },
  { pattern: /\bapi[_\s-]?key/i, label: 'API keys' },
  { pattern: /\btoken/i, label: 'tokens' },
  { pattern: /\bpassword/i, label: 'passwords' },
  { pattern: /\bauth(entication|orization)?\b/i, label: 'authentication' },
  { pattern: /\bsensitive\s+data/i, label: 'sensitive data' },
  { pattern: /\b(private|secret)\s+key/i, label: 'private keys' },
  { pattern: /\bgitignore\b.*\b(secret|env|key|credential)/i, label: 'gitignore for secrets' },
  { pattern: /\bNEVER\b.*\b(commit|push|expose|log|print)\b.*\b(secret|key|token|password|credential)/i, label: 'secret exposure prevention' },
];

module.exports = {
  name: 'security-invariants',
  description: 'Check if the primary instruction file mentions secrets/env vars/credentials handling',
  severity: 'info',
  maxPoints: 10,

  check(context) {
    const fileLabel = getPrimaryFileLabel(context);
    if (!context.claudeMd) {
      return {
        passed: false,
        score: 0,
        message: 'No agent instruction file found',
        details: [],
      };
    }

    const found = [];
    const lines = context.claudeMd.lines;

    for (let i = 0; i < lines.length; i++) {
      for (const { pattern, label } of SECURITY_PATTERNS) {
        if (pattern.test(lines[i])) {
          found.push({
            lineNumber: i + 1,
            label,
            text: lines[i].trim(),
          });
          break; // One match per line
        }
      }
    }

    if (found.length === 0) {
      return {
        passed: false,
        score: 0,
        message: `No security/credentials handling mentioned in ${fileLabel}`,
        details: [
          `${fileLabel} does not mention secrets, env vars, API keys, or credential handling`,
          'Consider adding a security section with rules about handling sensitive data',
        ],
      };
    }

    const details = found.map(
      (f) => `[line ${f.lineNumber}] Mentions ${f.label}: "${truncate(f.text, 70)}"`
    );

    // Score based on coverage breadth
    const uniqueLabels = new Set(found.map((f) => f.label));
    const score = Math.min(10, uniqueLabels.size * 3);

    return {
      passed: true,
      score,
      message: `Found ${uniqueLabels.size} security topic(s) covered`,
      details,
    };
  },
};

function truncate(str, len) {
  return str.length > len ? str.substring(0, len) + '...' : str;
}
