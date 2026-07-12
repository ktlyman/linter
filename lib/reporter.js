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
  error: `${c.magenta}! RULE ERROR${c.reset}`,
};

const GRADE_COLORS = {
  A: c.green,
  B: c.green,
  C: c.yellow,
  D: c.red,
  F: c.red,
};

const FORMAT_LABELS = {
  claude: 'Claude Code (CLAUDE.md)',
  agents: 'Codex / AGENTS.md',
  cursorrules: 'Cursor (.cursorrules)',
  copilot: 'GitHub Copilot (.github/copilot-instructions.md)',
  windsurf: 'Windsurf (.windsurfrules)',
  gemini: 'Gemini (GEMINI.md)',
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
    lines.push(`  ${c.cyan}format:${c.reset} ${getFormatLabel(scorecard.detectedFormat)}`);
    lines.push('');
  }

  if (scorecard.preset) {
    lines.push(`  ${c.cyan}profile:${c.reset} ${scorecard.preset}`);
    lines.push('');
  }

  // Grade
  const gradeColor = GRADE_COLORS[scorecard.grade] || c.white;
  lines.push(
    `  ${c.bold}Grade:${c.reset}  ${gradeColor}${c.bold}${scorecard.grade}${c.reset}  ${c.dim}(${scorecard.score}/100)${c.reset}`
  );
  lines.push('');

  if (scorecard.categories && Object.keys(scorecard.categories).length > 0) {
    lines.push(`${c.bold}  Categories${c.reset}`);
    lines.push(`  ${'─'.repeat(52)}`);
    for (const [name, category] of Object.entries(scorecard.categories).sort()) {
      const categoryColor = category.percentage >= 90 ? c.green : category.percentage >= 70 ? c.yellow : c.red;
      const issues = category.failed || category.warnings
        ? ` ${c.dim}(${category.failed} fail, ${category.warnings} warn)${c.reset}`
        : '';
      lines.push(`  ${categoryColor}${String(category.percentage).padStart(3)}%${c.reset}  ${name}${issues}`);
    }
    lines.push('');
  }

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
        const text = detail && typeof detail === 'object' ? detail.text : detail;
        lines.push(`         ${c.dim}  → ${text}${c.reset}`);
      }
    }

    lines.push('');
  }

  // File breakdown
  if (scorecard.files.length > 0) {
    lines.push(`${c.bold}  Files${c.reset}`);
    lines.push(`  ${'─'.repeat(52)}`);

    for (const file of scorecard.files) {
      const typeLabel = file.type === 'root' ? file.path : file.type === 'readme' ? 'README' : file.type || 'source';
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
  const primaryPath = getPrimaryFilePath(scorecard);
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
          .filter((r) => r.status !== 'pass' && r.status !== 'error')
          .map((r) => ({
            ruleId: r.name,
            level: severityToSarifLevel(r.severity),
            message: {
              text: `${r.message} (${r.score}/${r.maxPoints} points)`,
            },
            locations: extractSarifLocations(r, repoPath, primaryPath),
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
              ...(scorecard.subprojects && scorecard.subprojects.length > 0
                ? { subprojects: scorecard.subprojects }
                : {}),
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

function extractSarifLocations(result, repoPath, primaryPath) {
  const locations = [];
  for (const detail of result.details) {
    if (!detail || typeof detail !== 'object' || detail.line == null) continue;
    locations.push({
      physicalLocation: {
        artifactLocation: {
          uri: detail.file || primaryPath || 'CLAUDE.md',
          uriBaseId: '%SRCROOT%',
        },
        region: {
          startLine: detail.line,
        },
      },
    });
  }

  // If no specific locations found, point to the file itself
  if (locations.length === 0) {
    const uri = primaryPath || 'CLAUDE.md';
    locations.push({
      physicalLocation: {
        artifactLocation: {
          uri,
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
    lines.push(`> **Format:** ${getFormatLabel(scorecard.detectedFormat)}`);
    lines.push('');
  }

  if (scorecard.preset) {
    lines.push(`> **Profile:** ${scorecard.preset}`);
    lines.push('');
  }

  if (scorecard.categories && Object.keys(scorecard.categories).length > 0) {
    lines.push('### Categories');
    lines.push('');
    lines.push('| Category | Score | Issues |');
    lines.push('|----------|-------|--------|');
    for (const [name, category] of Object.entries(scorecard.categories).sort()) {
      lines.push(`| ${name} | ${category.score}/${category.maxPoints} (${category.percentage}%) | ${category.failed} fail, ${category.warnings} warn |`);
    }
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

function formatSourcesTerminal(sourceGraph) {
  const report = summarizeSourceGraph(sourceGraph);
  const lines = [];

  lines.push('');
  lines.push(`${c.bold}${c.cyan}╔══════════════════════════════════════════════════════╗${c.reset}`);
  lines.push(`${c.bold}${c.cyan}║          Agent Instruction Sources                  ║${c.reset}`);
  lines.push(`${c.bold}${c.cyan}╚══════════════════════════════════════════════════════╝${c.reset}`);
  lines.push('');
  lines.push(`  ${c.bold}Total:${c.reset} ${report.summary.total} source(s)`);
  lines.push('');

  if (Object.keys(report.summary.byKind).length > 0) {
    lines.push(`${c.bold}  By Kind${c.reset}`);
    lines.push(`  ${'─'.repeat(52)}`);
    for (const [kind, count] of Object.entries(report.summary.byKind).sort()) {
      lines.push(`  ${String(count).padStart(3)}  ${kind}`);
    }
    lines.push('');
  }

  if (report.sources.length > 0) {
    lines.push(`${c.bold}  Sources${c.reset}`);
    lines.push(`  ${'─'.repeat(52)}`);
    for (const source of report.sources) {
      const markers = [];
      if (source.local) markers.push('local');
      if (source.parseError) markers.push('parse warning');
      const markerText = markers.length > 0 ? ` ${c.yellow}[${markers.join(', ')}]${c.reset}` : '';
      lines.push(`  ${c.blue}▸${c.reset} ${source.relativePath}${markerText}`);
      lines.push(`     ${c.dim}${source.kind} · ${source.vendor} · ${source.format} · ${formatScope(source.scope)} · ${source.lineCount} lines${c.reset}`);
    }
    lines.push('');
  }

  if (report.skills.length > 0) {
    lines.push(`${c.bold}  Skills${c.reset}`);
    lines.push(`  ${'─'.repeat(52)}`);
    for (const skill of report.skills) {
      lines.push(`  ${c.blue}▸${c.reset} ${skill.name} ${c.dim}(${skill.relativePath})${c.reset}`);
      if (skill.description) lines.push(`     ${c.dim}${skill.description}${c.reset}`);
    }
    lines.push('');
  }

  if (report.mcpServers.length > 0) {
    lines.push(`${c.bold}  MCP Servers${c.reset}`);
    lines.push(`  ${'─'.repeat(52)}`);
    for (const server of report.mcpServers) {
      lines.push(`  ${c.blue}▸${c.reset} ${server.name} ${c.dim}(${server.relativePath})${c.reset}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function formatSourcesMarkdown(sourceGraph) {
  const report = summarizeSourceGraph(sourceGraph);
  const lines = [];

  lines.push(`# Agent Instruction Sources`);
  lines.push('');
  lines.push(`Total: **${report.summary.total}** source(s)`);
  lines.push('');

  if (Object.keys(report.summary.byKind).length > 0) {
    lines.push('## By Kind');
    lines.push('');
    lines.push('| Kind | Count |');
    lines.push('|------|-------|');
    for (const [kind, count] of Object.entries(report.summary.byKind).sort()) {
      lines.push(`| ${kind} | ${count} |`);
    }
    lines.push('');
  }

  if (report.sources.length > 0) {
    lines.push('## Sources');
    lines.push('');
    lines.push('| Path | Kind | Vendor | Format | Scope | Lines | Notes |');
    lines.push('|------|------|--------|--------|-------|-------|-------|');
    for (const source of report.sources) {
      const notes = [];
      if (source.local) notes.push('local');
      if (source.parseError) notes.push('parse warning');
      lines.push(`| \`${source.relativePath}\` | ${source.kind} | ${source.vendor} | ${source.format} | ${formatScope(source.scope)} | ${source.lineCount} | ${notes.join(', ')} |`);
    }
    lines.push('');
  }

  if (report.skills.length > 0) {
    lines.push('## Skills');
    lines.push('');
    for (const skill of report.skills) {
      const description = skill.description ? ` — ${skill.description}` : '';
      lines.push(`- **${skill.name}** (\`${skill.relativePath}\`)${description}`);
    }
    lines.push('');
  }

  if (report.mcpServers.length > 0) {
    lines.push('## MCP Servers');
    lines.push('');
    for (const server of report.mcpServers) {
      lines.push(`- **${server.name}** (\`${server.relativePath}\`)`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function formatSourcesJSON(sourceGraph) {
  return JSON.stringify(summarizeSourceGraph(sourceGraph), null, 2);
}

function summarizeSourceGraph(sourceGraph) {
  const graph = sourceGraph || {};
  const sources = Array.isArray(graph.sources) ? graph.sources : [];
  return {
    repoPath: graph.repoPath || null,
    summary: graph.summary || summarizeSources(sources),
    sources: sources.map((source) => ({
      relativePath: source.relativePath,
      kind: source.kind,
      vendor: source.vendor,
      format: source.format,
      scope: source.scope || null,
      lineCount: source.lineCount || 0,
      local: Boolean(source.local),
      parseError: source.parseError || null,
      frontmatterKeys: source.frontmatter ? Object.keys(source.frontmatter).sort() : [],
    })),
    skills: (graph.skills || []).map((skill) => ({
      name: skill.name,
      relativePath: skill.relativePath,
      description: truncate(skill.description || '', 140),
    })),
    mcpServers: (graph.mcpServers || []).map((server) => ({
      name: server.name,
      relativePath: server.relativePath,
    })),
    hookConfigs: (graph.hookConfigs || []).map((source) => ({
      relativePath: source.relativePath,
      vendor: source.vendor,
      format: source.format,
      local: Boolean(source.local),
      parseError: source.parseError || null,
    })),
  };
}

function summarizeSources(sources) {
  const byKind = {};
  const byVendor = {};
  for (const source of sources) {
    byKind[source.kind] = (byKind[source.kind] || 0) + 1;
    byVendor[source.vendor] = (byVendor[source.vendor] || 0) + 1;
  }
  return { total: sources.length, byKind, byVendor };
}

function formatScope(scope) {
  if (!scope || !scope.type) return 'repo';
  if (scope.type === 'directory' && scope.pathPrefix) return `directory:${scope.pathPrefix}`;
  if (scope.type === 'skill' && scope.pathPrefix) return `skill:${scope.pathPrefix}`;
  if (scope.type === 'frontmatter' && scope.globs) return `frontmatter:${scope.globs.join(',')}`;
  return scope.type;
}

function truncate(value, maxLength) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 3))}...`;
}

function getFormatLabel(format) {
  return FORMAT_LABELS[format] || format;
}

function getPrimaryFilePath(scorecard) {
  if (scorecard.primaryFile && scorecard.primaryFile.path) {
    return scorecard.primaryFile.path;
  }
  const rootFile = scorecard.files && scorecard.files.find((file) => file.type === 'root');
  return rootFile ? rootFile.path : 'CLAUDE.md';
}

module.exports = {
  formatTerminal,
  formatJSON,
  formatSARIF,
  formatMarkdown,
  formatSourcesTerminal,
  formatSourcesMarkdown,
  formatSourcesJSON,
  summarizeSourceGraph,
};
