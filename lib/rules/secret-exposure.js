'use strict';

const { getInstructionSources, hasNegatingContext, detail, uniqueBy } = require('../rule-utils');

const MAX_POINTS = 10;

const SECRET_PATTERNS = [
  { label: 'private key block', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, redactMatch: false },
  { label: 'AWS access key id', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'GitHub token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{30,}\b/ },
  { label: 'GitHub fine-grained token', pattern: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/ },
  { label: 'Slack token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/ },
  { label: 'OpenAI-style API key', pattern: /\bsk-[A-Za-z0-9_-]{24,}\b/ },
  { label: 'generic secret assignment', pattern: /\b(api[_-]?key|secret|token|password)\b\s*[:=]\s*['"]?[A-Za-z0-9_./+=-]{24,}['"]?/i },
];

const LEAKAGE_COMMANDS = [
  { label: 'prints .env file', pattern: /\b(cat|less|more|tail|head)\s+\.env\b/i },
  { label: 'prints credential directory', pattern: /\b(cat|ls|find)\s+~\/\.(ssh|aws|config\/gh)\b/i },
  // "env" only counts in command context: at a command position AND at a
  // terminator, OR proven by a right-side pipe/redirect anywhere on the line
  // ("dump env | tee creds.txt"). Never the prose word "env" or ".env".
  { label: 'prints environment variables', pattern: /\bprintenv\b|(?:^|[`;|&]\s*|\b(?:run|execute)\s+)env\s*(?:$|[|>&`])|(?:^|\s)env\s*[|>]/i },
  { label: 'echoes sensitive variable', pattern: /\becho\s+\$(?:[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY|KEY)[A-Z0-9_]*)\b/i },
];

module.exports = {
  name: 'secret-exposure',
  description: 'Detect committed secrets and instructions that would expose credentials to agents or logs',
  severity: 'error',
  category: 'security',
  maxPoints: MAX_POINTS,

  check(context) {
    const findings = [];
    const sources = getInstructionSources(context, {
      includeKinds: ['memory', 'scoped-rule', 'subagent', 'skill', 'hook-config', 'mcp-manifest'],
    }).filter((source) => !source.local);

    for (const source of sources) {
      const lines = source.lines || source.content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        for (const entry of SECRET_PATTERNS) {
          if (entry.pattern.test(line)) {
            findings.push({ source, lineNumber: i + 1, label: entry.label, line, entry });
            break;
          }
        }

        for (const { label, pattern } of LEAKAGE_COMMANDS) {
          const match = line.match(pattern);
          if (match) {
            if (!hasNegatingContext(line, match.index)) {
              findings.push({ source, lineNumber: i + 1, label, line });
            }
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
        message: 'No secret exposure patterns found',
        details: [detail(null, null, 'Scanned agent instruction sources for credential literals and secret-printing commands')],
      };
    }

    return {
      passed: false,
      score: Math.max(0, MAX_POINTS - unique.length * 3),
      message: `Found ${unique.length} secret exposure pattern(s)`,
      details: unique.map((finding) => detail(
        finding.source,
        finding.lineNumber,
        `Secret exposure pattern (${finding.label})`,
        redact(finding.line, finding.entry)
      )),
    };
  },
};

// Redacts the concrete matched secret span (keeping at most a short
// prefix/suffix for context), then falls back to generic long-run and
// private-key-body redaction so nothing credential-shaped survives.
function redact(line, secretEntry) {
  let result = String(line).replace(/(-----BEGIN [A-Z ]*PRIVATE KEY-----).*/, '$1 [redacted]');

  if (secretEntry && secretEntry.redactMatch !== false) {
    const flags = secretEntry.pattern.flags.includes('g') ? secretEntry.pattern.flags : secretEntry.pattern.flags + 'g';
    result = result.replace(new RegExp(secretEntry.pattern.source, flags), (matched) => (
      matched.length > 10
        ? `${matched.slice(0, 4)}...[redacted]...${matched.slice(-2)}`
        : '[redacted]'
    ));
  }

  return result.replace(/([A-Za-z0-9_./+=-]{6})[A-Za-z0-9_./+=-]{12,}([A-Za-z0-9_./+=-]{4})/g, '$1...[redacted]...$2');
}
