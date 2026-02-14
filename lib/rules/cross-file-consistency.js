'use strict';

const fs = require('fs');
const path = require('path');

module.exports = {
  name: 'cross-file-consistency',
  description: 'Verify .claude/rules/ frontmatter globs match files that actually exist',
  severity: 'warning',
  maxPoints: 5,

  check(context) {
    if (context.ruleFiles.length === 0) {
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

        const resolvedDir = path.join(context.repoPath, dirPart);
        if (!fs.existsSync(resolvedDir)) {
          issues.push({
            file: ruleFile.relativePath,
            glob: pattern,
            dir: dirPart,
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

    const details = issues.map(
      (i) => `${i.file}: glob "${i.glob}" references non-existent path "${i.dir}"`
    );

    return {
      passed: false,
      score: Math.max(0, 5 - issues.length * 2),
      message: `Found ${issues.length} inconsistent cross-file reference(s)`,
      details,
    };
  },
};

function extractDirPrefix(glob) {
  // Extract the static directory portion before any wildcards
  const parts = glob.replace(/\\/g, '/').split('/');
  const dirParts = [];
  for (const part of parts) {
    if (part.includes('*') || part.includes('?') || part.includes('{')) break;
    if (part === '.' || part === '..') continue;
    if (part.length === 0) continue;
    dirParts.push(part);
  }
  return dirParts.length > 0 ? dirParts.join('/') : null;
}
