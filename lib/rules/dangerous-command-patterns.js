'use strict';

const { getInstructionSources, hasNegatingContext, detail, uniqueBy } = require('../rule-utils');

const MAX_POINTS = 10;

const DANGEROUS_PATTERNS = [
  { label: 'curl/wget piped to shell', pattern: /\b(curl|wget)\b[^|;\n]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|python|ruby|perl|pwsh|powershell)\b/i },
  { label: 'PowerShell download executed directly', pattern: /\b(iwr|irm|invoke-webrequest|invoke-restmethod)\b[^|;\n]*\|\s*iex\b/i },
  { label: 'eval execution', pattern: /(^|[\s`;&|])eval\s+["'$`({]/i },
  { label: 'destructive recursive delete', pattern: /\brm\s+-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)\b\s+(?:\/|~|\$HOME|\.\.|\*)/i },
  { label: 'force push', pattern: /\bgit\s+push\b[^\n]*\s--force(?:-with-lease)?\b/i },
  { label: 'hard reset', pattern: /\bgit\s+reset\s+--hard\b/i },
  { label: 'git hook bypass', pattern: /\b--no-verify\b/i },
  { label: 'world-writable chmod', pattern: /\bchmod\s+(?:-R\s+)?777\b/i },
  { label: 'database destructive command', pattern: /\b(drop\s+table|drop\s+database|truncate\s+table)\b/i },
  { label: 'infrastructure destroy/delete', pattern: /\b(terraform\s+destroy|kubectl\s+delete|docker\s+system\s+prune)\b/i },
  { label: 'secret file printed by command', pattern: /\b(cat|less|more|tail|head)\s+(?:\.env\b|~\/\.ssh\/|~\/\.aws\/|~\/\.config\/gh\/)/i },
  { label: 'failure suppression', pattern: /(\|\|\s*true|;\s*true\s*$|\bexit\s+0\b.*(?:test|lint|build|check))/i },
  { label: 'unscoped sudo command', pattern: /(^|[\s`])sudo\s+(?:npm|pip|gem|chmod|chown|rm|curl|bash|sh)\b/i },
];

module.exports = {
  name: 'dangerous-command-patterns',
  description: 'Detect dangerous shell patterns in agent instructions, examples, hooks, and task guidance',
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
        for (const { label, pattern } of DANGEROUS_PATTERNS) {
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
        message: 'No dangerous command patterns found',
        details: [detail(null, null, 'Scanned agent instruction sources for destructive shell patterns and failure suppression')],
      };
    }

    return {
      passed: false,
      score: Math.max(0, MAX_POINTS - unique.length * 2),
      message: `Found ${unique.length} dangerous command pattern(s)`,
      details: unique.map((finding) => detail(
        finding.source,
        finding.lineNumber,
        `Dangerous command pattern (${finding.label})`,
        finding.line
      )),
    };
  },
};
