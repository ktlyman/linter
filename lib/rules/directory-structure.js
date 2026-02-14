'use strict';

const VAGUE_NAMES = [
  /^rule\d+$/i,
  /^misc$/i,
  /^other$/i,
  /^stuff$/i,
  /^temp$/i,
  /^tmp$/i,
  /^notes$/i,
  /^untitled$/i,
  /^new$/i,
  /^test$/i,
  /^rules?$/i,
];

module.exports = {
  name: 'directory-structure',
  description: 'Rule files should have descriptive names and valid frontmatter if present',
  severity: 'warning',
  maxPoints: 10,

  check(context) {
    // If no .claude/rules/ directory, this rule is informational
    if (context.ruleFiles.length === 0) {
      return {
        passed: true,
        score: 10,
        message: 'No .claude/rules/ directory found (rule is N/A)',
        details: ['No scoped rule files to check'],
      };
    }

    const issues = [];

    for (const ruleFile of context.ruleFiles) {
      // Check for vague names
      const isVague = VAGUE_NAMES.some((p) => p.test(ruleFile.name));
      if (isVague) {
        issues.push({
          file: ruleFile.relativePath,
          issue: `Non-descriptive filename "${ruleFile.name}.md" — use a name that describes the rule's purpose`,
        });
      }

      // Check frontmatter if present
      if (ruleFile.frontmatter) {
        const hasPaths = ruleFile.frontmatter.paths || ruleFile.frontmatter.globs;
        if (!hasPaths) {
          issues.push({
            file: ruleFile.relativePath,
            issue: 'Has YAML frontmatter but missing paths/globs field for scoping',
          });
        }
      }
    }

    if (issues.length === 0) {
      return {
        passed: true,
        score: 10,
        message: `All ${context.ruleFiles.length} rule file(s) have proper structure`,
        details: context.ruleFiles.map((f) => `${f.relativePath}: OK`),
      };
    }

    const details = issues.map((i) => `${i.file}: ${i.issue}`);
    const score = Math.max(0, 10 - issues.length * 3);

    return {
      passed: false,
      score,
      message: `Found ${issues.length} directory structure issue(s)`,
      details,
    };
  },
};
