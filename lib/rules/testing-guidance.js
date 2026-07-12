'use strict';

const { getPrimaryFileLabel } = require('../rule-utils');
const { getCodeBlockLines } = require('../parser');

const TESTING_HEADING_PATTERNS = [
  /^#+\s*testing(\s+(changes?|patterns?|guidance|standards?|conventions?|and\s+isolation))?/i,
  /^#+\s*test\s+(patterns?|isolation|structure|organization|conventions?)/i,
  /^#+\s*(how\s+to\s+test|running\s+tests?|test\s+setup)/i,
];

const TESTING_GUIDANCE_PATTERNS = [
  { pattern: /\b(mock(s|ing)?|stub(s|bing)?|fake(s|ing)?|spy|spies)\b/i, label: 'mocking patterns' },
  { pattern: /\b(fixture(s)?|test\s+data|seed\s+data|factory|factories)\b/i, label: 'fixture conventions' },
  { pattern: /\b(isolat(e|ion|ed))\b/i, label: 'test isolation' },
  { pattern: /\b(patch(ing)?|monkey-?patch)\b/i, label: 'patching guidance' },
  { pattern: /\b(integration\s+tests?|unit\s+tests?|e2e|end-to-end)\b/i, label: 'test type guidance' },
  { pattern: /\b(before|after)(Each|All)?\b.*\b(clean|setup|teardown|reset)/i, label: 'test lifecycle hooks' },
  { pattern: /\btests?\s+(must|should|MUST|SHOULD)\b/i, label: 'test requirements' },
  { pattern: /\btest\s+(director(y|ies)|folder|file|structure)\b/i, label: 'test structure' },
  { pattern: /\b(snapshot|golden|baseline)\s+(test|comparison)/i, label: 'snapshot testing' },
  { pattern: /\b(in-memory|temp\s*(dir|directory|folder)|mkdtemp)/i, label: 'test environment isolation' },
];

// Command patterns to skip (already covered by validation-commands rule)
const COMMAND_ONLY_PATTERN = /^\s*[-*]\s*(you\s+)?(MUST|SHOULD|must|should)?\s*(run\s+)?`[^`]+`\s*$/;

module.exports = {
  name: 'testing-guidance',
  description: 'Check for testing guidance beyond test commands: mock patterns, fixture conventions, test isolation',
  severity: 'info',
  maxPoints: 5,

  check(context) {
    const fileLabel = getPrimaryFileLabel(context);
    if (!context.claudeMd || typeof context.claudeMd.content !== 'string') {
      return { passed: false, score: 0, message: 'No agent instruction file found', details: [] };
    }

    const lines = context.claudeMd.lines;
    const codeLines = getCodeBlockLines(context.claudeMd.content);
    const found = [];
    let hasHeading = false;
    let headingLine = -1;

    // Check for testing-related rule files
    let hasTestingRuleFile = false;
    for (const rf of (context.ruleFiles || [])) {
      const name = (rf.name || rf.relativePath || '').toLowerCase();
      if (/test(ing)?/.test(name)) {
        hasTestingRuleFile = true;
        found.push({ lineNumber: 0, label: 'testing rule file', text: rf.relativePath || rf.name });
      }
    }

    // Find testing headings
    for (let i = 0; i < lines.length; i++) {
      if (codeLines.has(i)) continue;
      for (const pattern of TESTING_HEADING_PATTERNS) {
        if (pattern.test(lines[i])) {
          hasHeading = true;
          headingLine = i;
          found.push({ lineNumber: i + 1, label: 'section heading', text: lines[i].trim() });
          break;
        }
      }
    }

    // Scan content under testing headings for guidance (not just commands)
    let guidanceCount = 0;
    if (hasHeading) {
      for (let i = headingLine + 1; i < lines.length; i++) {
        if (codeLines.has(i)) continue;
        if (/^#+\s+/.test(lines[i]) && i !== headingLine) break;

        // Skip command-only lines
        if (COMMAND_ONLY_PATTERN.test(lines[i])) continue;

        for (const { pattern, label } of TESTING_GUIDANCE_PATTERNS) {
          if (pattern.test(lines[i])) {
            guidanceCount++;
            found.push({ lineNumber: i + 1, label, text: lines[i].trim() });
            break;
          }
        }
      }
    }

    // Also scan globally for testing guidance patterns (some projects scatter testing advice)
    if (!hasHeading) {
      for (let i = 0; i < lines.length; i++) {
        if (codeLines.has(i)) continue;
        for (const { pattern, label } of TESTING_GUIDANCE_PATTERNS) {
          if (pattern.test(lines[i])) {
            guidanceCount++;
            found.push({ lineNumber: i + 1, label, text: lines[i].trim() });
            break;
          }
        }
      }
    }

    if (found.length === 0) {
      return {
        passed: false,
        score: 0,
        message: `No testing guidance found in ${fileLabel}`,
        details: ['Consider adding testing guidance: mock patterns, fixture conventions, test isolation rules'],
      };
    }

    const details = found.map((f) =>
      f.lineNumber === 0
        ? `Found ${f.label}: ${f.text}`
        : `[line ${f.lineNumber}] ${f.label}: "${truncate(f.text, 70)}"`
    );

    const uniqueLabels = new Set(found.map((f) => f.label));
    let score;

    if (hasTestingRuleFile) {
      score = 5;
    } else if (hasHeading && guidanceCount >= 2) {
      score = 5;
    } else if (hasHeading && guidanceCount === 1) {
      score = 3;
    } else if (hasHeading) {
      score = 1;
    } else if (guidanceCount >= 2) {
      score = 3;
    } else {
      score = 1;
    }

    return {
      passed: true,
      score,
      message: `Found ${uniqueLabels.size} testing guidance topic(s)`,
      details,
    };
  },
};

function truncate(str, len) {
  return str.length > len ? str.substring(0, len) + '...' : str;
}
