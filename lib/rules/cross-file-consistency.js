'use strict';

const fs = require('fs');
const { resolveInsideRepo } = require('../path-utils');
const { detail } = require('../rule-utils');

module.exports = {
  name: 'cross-file-consistency',
  description: 'Verify .claude/rules/ frontmatter globs match files that actually exist',
  severity: 'warning',
  maxPoints: 5,

  check(context) {
    if (!context.ruleFiles || context.ruleFiles.length === 0) {
      return {
        passed: true,
        score: 5,
        message: 'No .claude/rules/ files to check (rule is N/A)',
        details: ['No scoped rule files with frontmatter to validate'],
      };
    }

    const issues = [];
    const validCount = [];

    for (const ruleFile of context.ruleFiles) {
      if (!ruleFile.frontmatter) continue;

      // Check globs/paths fields
      const globsField = ruleFile.frontmatter.globs || ruleFile.frontmatter.paths;
      if (!globsField) continue;

      // Parse comma-separated globs
      const patterns = globsField.split(',').map((g) => g.trim()).filter(Boolean);

      for (const pattern of patterns) {
        // Extract the directory prefix from the glob to check existence
        const dirPart = extractDirPrefix(pattern);
        if (!dirPart) continue;

        const resolvedDir = resolveInsideRepo(context.repoPath, dirPart);
        if (!resolvedDir) {
          issues.push({
            ruleFile,
            glob: pattern,
            dir: dirPart,
            reason: 'escapes repository root',
          });
          continue;
        }

        if (!fs.existsSync(resolvedDir)) {
          issues.push({
            ruleFile,
            glob: pattern,
            dir: dirPart,
            reason: 'references non-existent path',
          });
        } else {
          validCount.push({ file: ruleFile.relativePath, glob: pattern });
        }
      }
    }

    if (issues.length === 0) {
      const details = validCount.length > 0
        ? [`All ${validCount.length} frontmatter glob(s) reference existing paths`]
        : ['No frontmatter globs to validate'];
      return {
        passed: true,
        score: 5,
        message: 'Cross-file references are consistent',
        details,
      };
    }

    const details = issues.map((i) => detail(
      i.ruleFile,
      findFrontmatterFieldLine(i.ruleFile),
      `Frontmatter glob "${i.glob}" ${i.reason}`,
      i.dir
    ));

    return {
      passed: false,
      score: Math.max(0, 5 - issues.length * 2),
      message: `Found ${issues.length} inconsistent cross-file reference(s)`,
      details,
    };
  },
};

// Best-effort line number for the globs/paths frontmatter field so the
// detail anchors inside the rule file; null when the content is unavailable
function findFrontmatterFieldLine(ruleFile) {
  const lines = ruleFile.lines || (ruleFile.content ? ruleFile.content.split('\n') : null);
  if (!lines) return null;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(globs|paths)\s*:/.test(lines[i])) return i + 1;
  }
  return null;
}

function extractDirPrefix(glob) {
  // Extract the static directory portion before any wildcards
  const normalized = glob.replace(/\\/g, '/');
  const parts = normalized.split('/');
  if (normalized.startsWith('/') || parts.includes('..')) {
    return normalized;
  }

  const dirParts = [];
  for (const part of parts) {
    if (part.includes('*') || part.includes('?') || part.includes('{')) break;
    if (part === '.' || part === '..') continue;
    if (part.length === 0) continue;
    dirParts.push(part);
  }
  return dirParts.length > 0 ? dirParts.join('/') : null;
}
