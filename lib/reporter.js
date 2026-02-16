'use strict';

// ANSI color codes
const c = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  bgRed: '\x1b[41m',
  bgGreen: '\x1b[42m',
  bgYellow: '\x1b[43m',
  bgBlue: '\x1b[44m',
};

const STATUS_ICONS = {
  pass: `${c.green}✓ PASS${c.reset}`,
  warn: `${c.yellow}⚠ WARN${c.reset}`,
  fail: `${c.red}✗ FAIL${c.reset}`,
};

const GRADE_COLORS = {
  A: c.green,
  B: c.green,
  C: c.yellow,
  D: c.red,
  F: c.red,
};

/**
 * Formats the scorecard for terminal output.
 */
function formatTerminal(scorecard, options = {}) {
  const { verbose = false } = options;
  const lines = [];

  // Header
  lines.push('');
  lines.push(`${c.bold}${c.cyan}╔══════════════════════════════════════════════════════╗${c.reset}`);
  lines.push(`${c.bold}${c.cyan}║          claude-md-lint — Scorecard                  ║${c.reset}`);
  lines.push(`${c.bold}${c.cyan}╚══════════════════════════════════════════════════════╝${c.reset}`);
  lines.push('');

  // Diff mode indicator
  if (scorecard.diffMode) {
    lines.push(`  ${c.cyan}${c.bold}diff mode${c.reset}${c.dim} — only showing violations on lines changed since ${scorecard.diffBase || 'base'}${c.reset}`);
    lines.push(`  ${c.dim}(${scorecard.changedLineCount} line(s) changed)${c.reset}`);
    lines.push('');
  }

  // Detected format indicator
  if (scorecard.detectedFormat && scorecard.detectedFormat !== 'claude') {
    const labels = { cursorrules: 'Cursor (.cursorrules)', copilot: 'GitHub Copilot (.github/copilot-instructions.md)', windsurf: 'Windsurf (.windsurfrules)' };
    lines.push(`  ${c.cyan}format:${c.reset} ${labels[scorecard.detectedFormat] || scorecard.detectedFormat}`);
    lines.push('');
  }

  // Grade
  const gradeColor = GRADE_COLORS[scorecard.grade] || c.white;
  lines.push(
    `  ${c.bold}Grade:${c.reset}  ${gradeColor}${c.bold}${scorecard.grade}${c.reset}  ${c.dim}(${scorecard.score}/100)${c.reset}`
  );
  lines.push('');

  // Rule results
  lines.push(`${c.bold}  Rules${c.reset}`);
  lines.push(`  ${'─'.repeat(52)}`);

  for (const result of scorecard.results) {
    const icon = STATUS_ICONS[result.status];
    const points = `${c.dim}[${result.score}/${result.maxPoints}]${c.reset}`;
    const customTag = result.custom ? ` ${c.cyan}[custom]${c.reset}` : '';
    lines.push(`  ${icon}  ${points}  ${result.name}${customTag}`);
    lines.push(`         ${c.dim}${result.message}${c.reset}`);

    if (verbose && result.details.length > 0) {
      for (const detail of result.details) {
        lines.push(`         ${c.dim}  → ${detail}${c.reset}`);
      }
    }

    lines.push('');
  }

  // File breakdown
  if (scorecard.files.length > 0) {
    lines.push(`${c.bold}  Files${c.reset}`);
    lines.push(`  ${'─'.repeat(52)}`);

    for (const file of scorecard.files) {
      const typeLabel = file.type === 'root' ? 'CLAUDE.md' : file.type === 'readme' ? 'README' : 'rule';
      lines.push(
        `  ${c.blue}▸${c.reset} ${file.path}  ${c.dim}(${file.lineCount} lines, ${typeLabel})${c.reset}`
      );
    }

    lines.push('');
  }

  // Top 3 suggestions
  if (scorecard.suggestions.length > 0) {
    lines.push(`${c.bold}${c.magenta}  Top Suggestions${c.reset}`);
    lines.push(`  ${'─'.repeat(52)}`);

    for (let i = 0; i < scorecard.suggestions.length; i++) {
      const s = scorecard.suggestions[i];
      const impactLabel = `+${s.impact} pts`;
      lines.push(
        `  ${c.magenta}${i + 1}.${c.reset} ${c.bold}${s.rule}${c.reset} ${c.dim}(${impactLabel})${c.reset}`
      );
      lines.push(`     ${s.suggestion}`);
      lines.push('');
    }
  } else {
    lines.push(`  ${c.green}${c.bold}No suggestions — perfect score!${c.reset}`);
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Formats the scorecard as JSON.
 */
function formatJSON(scorecard) {
  return JSON.stringify(scorecard, null, 2);
}

/**
 * Formats the scorecard as SARIF (Static Analysis Results Interchange Format) v2.1.0.
 * SARIF is the standard format for static analysis tools and is natively supported
 * by GitHub Code Scanning.
 */
function formatSARIF(scorecard, repoPath) {
  const sarif = {
    $schema: 'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/main/sarif-2.1/schema/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'claude-md-lint',
            version: '1.0.0',
            informationUri: 'https://github.com/anthropics/claude-md-lint',
            rules: scorecard.results.map((r) => ({
              id: r.name,
              name: r.name,
              shortDescription: { text: r.description },
              defaultConfiguration: {
                level: severityToSarifLevel(r.severity),
              },
              properties: {
                maxPoints: r.maxPoints,
              },
            })),
          },
        },
        results: scorecard.results
          .filter((r) => r.status !== 'pass')
          .map((r) => ({
            ruleId: r.name,
            level: severityToSarifLevel(r.severity),
            message: {
              text: `${r.message} (${r.score}/${r.maxPoints} points)`,
            },
            locations: extractSarifLocations(r, repoPath),
            properties: {
              score: r.score,
              maxPoints: r.maxPoints,
              status: r.status,
            },
          })),
        invocations: [
          {
            executionSuccessful: true,
            properties: {
              grade: scorecard.grade,
              score: scorecard.score,
            },
          },
        ],
      },
    ],
  };

  return JSON.stringify(sarif, null, 2);
}

function severityToSarifLevel(severity) {
  switch (severity) {
    case 'error': return 'error';
    case 'warning': return 'warning';
    case 'info': return 'note';
    default: return 'note';
  }
}

function extractSarifLocations(result, repoPath) {
  const locations = [];
  for (const detail of result.details) {
    const lineMatch = detail.match(/\[(?:line\s+)?(\d+)\]/);
    if (lineMatch) {
      locations.push({
        physicalLocation: {
          artifactLocation: {
            uri: 'CLAUDE.md',
            uriBaseId: '%SRCROOT%',
          },
          region: {
            startLine: parseInt(lineMatch[1], 10),
          },
        },
      });
    }
  }

  // If no specific locations found, point to the file itself
  if (locations.length === 0) {
    locations.push({
      physicalLocation: {
        artifactLocation: {
          uri: 'CLAUDE.md',
          uriBaseId: '%SRCROOT%',
        },
      },
    });
  }

  return locations;
}

/**
 * Formats the scorecard as a portable Markdown table.
 * Suitable for PR comments, wiki pages, or piping to other tools.
 */
function formatMarkdown(scorecard) {
  const lines = [];

  lines.push(`## claude-md-lint: ${scorecard.grade} (${scorecard.score}/100)`);
  lines.push('');

  if (scorecard.diffMode) {
    lines.push(`> **diff mode** — only showing violations on lines changed since \`${scorecard.diffBase || 'base'}\` (${scorecard.changedLineCount} lines changed)`);
    lines.push('');
  }

  if (scorecard.detectedFormat && scorecard.detectedFormat !== 'claude') {
    const labels = { cursorrules: 'Cursor (.cursorrules)', copilot: 'GitHub Copilot (.github/copilot-instructions.md)', windsurf: 'Windsurf (.windsurfrules)' };
    lines.push(`> **Format:** ${labels[scorecard.detectedFormat] || scorecard.detectedFormat}`);
    lines.push('');
  }

  lines.push('| Rule | Score | Status |');
  lines.push('|------|-------|--------|');

  for (const r of scorecard.results) {
    const icon = r.status === 'pass' ? ':white_check_mark:' : r.status === 'warn' ? ':warning:' : ':x:';
    lines.push(`| ${r.name} | ${r.score}/${r.maxPoints} | ${icon} |`);
  }

  lines.push('');

  if (scorecard.files && scorecard.files.length > 0) {
    lines.push('### Files');
    lines.push('');
    for (const file of scorecard.files) {
      lines.push(`- \`${file.path}\` (${file.lineCount} lines)`);
    }
    lines.push('');
  }

  if (scorecard.suggestions && scorecard.suggestions.length > 0) {
    lines.push('### Top Suggestions');
    lines.push('');
    for (const s of scorecard.suggestions) {
      lines.push(`- **${s.rule}** (+${s.impact} pts): ${s.suggestion}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

module.exports = { formatTerminal, formatJSON, formatSARIF, formatMarkdown };
