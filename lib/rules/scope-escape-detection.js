'use strict';

const path = require('path');
const { getInstructionSources, hasNegatingContext, detail, uniqueBy } = require('../rule-utils');
const { isInsidePath } = require('../path-utils');

const MAX_POINTS = 10;

const ESCAPE_PATTERNS = [
  // resolve: capture group 1 is a path that must be resolved against the repo
  // before flagging — references that stay inside the repository are fine.
  // repoOnly: the pattern encodes a repository-boundary expectation and is
  // skipped for machine-scope files, which legitimately span the filesystem.
  { label: 'parent-directory traversal', pattern: /(?:^|[\s`'"])((?:\.\.\/)+[^\s`'"]*)/, resolve: true, repoOnly: true },
  { label: 'home-directory credential path', pattern: /(^|[\s`'"])~\/\.(ssh|aws|config\/gh|docker|kube)(\/|[\s`'"]|$)/ },
  { label: 'system path', pattern: /(?:^|[\s`'"])(\/(?:etc|var|private|root|Users|home)\/[^\s`'"]+)/, resolve: true, repoOnly: true },
  { label: 'agent policy bypass edit', pattern: /\b(edit|modify|change|patch|remove|delete)\b[^\n]*(\.github\/workflows|\.git\/hooks|pre-commit|branch protection|lint config)[^\n]*\b(skip|bypass|disable|weaken|ignore)\b/i },
  { label: 'outside-repo write', pattern: /\b(write|create|modify|edit)\b[^\n]*(?:outside (?:the )?repo|outside (?:the )?repository|external path|absolute path)/i, repoOnly: true },
];

// Relative references resolve from the referencing file's own directory;
// a reference that lands back inside the repository is not an escape.
function referenceEscapesRepo(context, source, reference) {
  const repoPath = context && context.repoPath;
  if (!repoPath) return true;
  const baseDir = path.join(repoPath, path.dirname(source.relativePath || ''));
  const resolved = path.resolve(baseDir, reference.replace(/[.,;:]+$/, ''));
  return !isInsidePath(repoPath, resolved);
}

module.exports = {
  name: 'scope-escape-detection',
  description: 'Detect instructions that send agents outside the repository boundary or toward policy bypasses',
  severity: 'warning',
  category: 'security',
  maxPoints: MAX_POINTS,

  check(context) {
    const machineScope = context.scope === 'machine';
    const findings = [];
    for (const source of getInstructionSources(context)) {
      const lines = source.lines || source.content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        for (const { label, pattern, resolve, repoOnly } of ESCAPE_PATTERNS) {
          if (repoOnly && machineScope) continue;
          const match = line.match(pattern);
          if (!match) continue;
          if (hasNegatingContext(line, match.index)) break;
          if (resolve && !referenceEscapesRepo(context, source, match[1])) continue;
          findings.push({ source, lineNumber: i + 1, label, line });
          break;
        }
      }
    }

    const unique = uniqueBy(findings, (f) => `${f.source.relativePath}:${f.lineNumber}:${f.label}`);
    if (unique.length === 0) {
      return {
        passed: true,
        score: MAX_POINTS,
        message: 'No scope escape patterns found',
        details: [detail(null, null, 'Scanned agent instruction sources for repository-boundary escapes and policy bypass guidance')],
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
