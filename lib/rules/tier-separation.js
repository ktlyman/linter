'use strict';

const { getPrimaryFileLabel, detail, fencedLineMask } = require('../rule-utils');

const README_PATTERNS = [
  { pattern: /^#+\s*(getting\s+started|quickstart|quick\s+start)/i, label: 'quickstart guide' },
  { pattern: /^#+\s*(installation|install|setup\s+guide)/i, label: 'installation section' },
  { pattern: /^#+\s*(tech(nology)?\s+stack|built\s+with|technologies|stack)/i, label: 'tech stack list' },
  { pattern: /^#+\s*(about|overview|introduction|what\s+is)/i, label: 'project description' },
  { pattern: /^#+\s*(features|highlights)/i, label: 'feature list' },
  { pattern: /^#+\s*(license|contributing|contributors)/i, label: 'project metadata' },
  { pattern: /^#+\s*(badges|status)/i, label: 'badges section' },
];

const RUNBOOK_PATTERNS = [
  { pattern: /^#+\s*(step\s+\d|phase\s+\d)/i, label: 'numbered step heading' },
  { pattern: /^\d+\.\s+(First|Then|Next|After|Finally|Now)\b/i, label: 'sequential procedural step' },
  { pattern: /^#+\s*(deployment\s+(guide|process|steps)|how\s+to\s+deploy)/i, label: 'deployment runbook' },
  { pattern: /^#+\s*(migration\s+(guide|steps|process))/i, label: 'migration runbook' },
  { pattern: /^#+\s*(troubleshooting|debugging\s+guide)/i, label: 'troubleshooting guide' },
];

module.exports = {
  name: 'tier-separation',
  description: 'Flag content that belongs in README or a skill/playbook instead of the instruction file',
  severity: 'warning',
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

    const issues = [];
    const lines = context.claudeMd.lines;
    const fenced = fencedLineMask(lines);

    for (let i = 0; i < lines.length; i++) {
      // Lines inside fenced code blocks are examples, not document structure
      // (a bash comment like "# install dependencies" is not a heading).
      if (fenced[i]) continue;
      const line = lines[i];

      for (const { pattern, label } of README_PATTERNS) {
        if (pattern.test(line)) {
          issues.push({
            lineNumber: i + 1,
            text: line.trim(),
            suggestion: `"${label}" belongs in README.md, not ${fileLabel}`,
          });
        }
      }

      for (const { pattern, label } of RUNBOOK_PATTERNS) {
        if (pattern.test(line)) {
          issues.push({
            lineNumber: i + 1,
            text: line.trim(),
            suggestion: `"${label}" belongs in a skill/playbook, not ${fileLabel}`,
          });
        }
      }
    }

    if (issues.length === 0) {
      return {
        passed: true,
        score: 10,
        message: 'Content is properly tiered',
        details: [`No README-style or runbook content detected in ${fileLabel}`],
      };
    }

    const details = issues.map(
      (i) => detail(context.claudeMd, i.lineNumber, i.suggestion, i.text)
    );

    return {
      passed: false,
      score: Math.max(0, 10 - issues.length * 2),
      message: `Found ${issues.length} tier separation issue(s)`,
      details,
    };
  },
};
