'use strict';

const { getPrimaryFileLabel } = require('../rule-utils');

module.exports = {
  name: 'duplication-detection',
  description: 'Detect significant overlapping content between README.md and the primary instruction file',
  severity: 'warning',
  maxPoints: 10,

  check(context) {
    const fileLabel = getPrimaryFileLabel(context);
    if (!context.claudeMd || typeof context.claudeMd.content !== 'string') {
      return {
        passed: false,
        score: 0,
        message: 'No agent instruction file found',
        details: [],
      };
    }

    if (!context.readmeMd) {
      return {
        passed: true,
        score: 10,
        message: 'No README.md found — no duplication possible',
        details: [`Only ${fileLabel} exists; duplication check not applicable`],
      };
    }

    const claudeLines = normalizeLines(context.claudeMd.content);
    const readmeLines = normalizeLines(context.readmeMd.content);

    // Build a set of significant lines from README
    const readmeSet = new Set();
    for (const line of readmeLines) {
      if (line.length >= 20) {
        readmeSet.add(line);
      }
    }

    // Find duplicated lines
    const duplicated = [];
    const claudeRawLines = context.claudeMd.lines;
    for (let i = 0; i < claudeRawLines.length; i++) {
      const normalized = normalizeLine(claudeRawLines[i]);
      if (normalized.length >= 20 && readmeSet.has(normalized)) {
        duplicated.push({
          lineNumber: i + 1,
          text: claudeRawLines[i].trim(),
        });
      }
    }

    // Also check for duplicated command blocks
    const claudeCommands = extractCodeBlocks(context.claudeMd.content);
    const readmeCommands = extractCodeBlocks(context.readmeMd.content);
    const readmeCmdSet = new Set(readmeCommands.map((c) => c.normalized));
    const duplicatedCommands = claudeCommands.filter((c) => readmeCmdSet.has(c.normalized));

    const totalDuplicates = duplicated.length + duplicatedCommands.length;

    if (totalDuplicates === 0) {
      return {
        passed: true,
        score: 10,
        message: `No significant duplication detected between ${fileLabel} and README.md`,
        details: ['Content appears distinct between the two files'],
      };
    }

    const details = [];
    if (duplicated.length > 0) {
      details.push(`${duplicated.length} line(s) duplicated from README.md:`);
      for (const d of duplicated.slice(0, 5)) {
        details.push(`  [line ${d.lineNumber}] "${truncate(d.text, 70)}"`);
      }
      if (duplicated.length > 5) {
        details.push(`  ... and ${duplicated.length - 5} more`);
      }
    }
    if (duplicatedCommands.length > 0) {
      details.push(`${duplicatedCommands.length} code block(s) duplicated from README.md`);
    }

    const score = Math.max(0, 10 - totalDuplicates * 2);

    return {
      passed: false,
      score,
      message: `Found ${totalDuplicates} duplication(s) across ${fileLabel} and README.md`,
      details,
    };
  },
};

function normalizeLine(line) {
  return line.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeLines(content) {
  return content.split('\n').map(normalizeLine).filter((l) => l.length > 0);
}

function extractCodeBlocks(content) {
  const blocks = [];
  const regex = /```[\s\S]*?```/g;
  let match;
  while ((match = regex.exec(content)) !== null) {
    const block = match[0];
    blocks.push({
      raw: block,
      normalized: block.trim().toLowerCase().replace(/\s+/g, ' '),
    });
  }
  return blocks;
}

function truncate(str, len) {
  return str.length > len ? str.substring(0, len) + '...' : str;
}
