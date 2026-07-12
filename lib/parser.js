'use strict';

const fs = require('fs');
const path = require('path');
const { buildSourceGraph } = require('./source-graph');

/**
 * Supported agent instruction file formats and their primary filenames.
 */
const AGENT_FORMATS = {
  claude: { files: ['CLAUDE.md'], label: 'Claude Code' },
  agents: { files: ['AGENTS.md'], label: 'Codex / AGENTS.md' },
  gemini: { files: ['GEMINI.md'], label: 'Gemini' },
  cursorrules: { files: ['.cursorrules'], label: 'Cursor' },
  copilot: { files: ['.github/copilot-instructions.md'], label: 'GitHub Copilot' },
  windsurf: { files: ['.windsurfrules'], label: 'Windsurf' },
};

/**
 * Detection order for auto-detect mode. Claude and the universal AGENTS.md
 * rank first; GEMINI.md sits with the other vendor-specific formats. This
 * mirrors the memory-file set that lib/source-graph.js already discovers, so
 * a repo with a GEMINI.md is parsed instead of being silently ignored.
 */
const AUTO_DETECT_ORDER = ['claude', 'agents', 'gemini', 'cursorrules', 'copilot', 'windsurf'];

/**
 * Reads and parses the .claude/ directory structure and agent instruction files
 * for a given repository path. Supports recursive discovery for monorepos
 * and multiple agent config formats.
 */
function parseRepo(repoPath, options = {}) {
  const { recursive = false, depth = 1, format = 'auto', scope = 'repo' } = options;

  const context = {
    repoPath: path.resolve(repoPath),
    // 'repo' (default): instructions are expected to stay inside the repo.
    // 'machine': the file is a machine/user-level contract (e.g. a parent
    // ~/Projects/CLAUDE.md); absolute and home paths are legitimate and
    // repo-scoped requirements like build commands are waived by rules.
    scope: scope === 'machine' ? 'machine' : 'repo',
    claudeMd: null,
    readmeMd: null,
    claudeDir: null,
    ruleFiles: [],
    subprojects: [],
    agentFiles: [],
    detectedFormat: null,
    sourceGraph: null,
    sources: [],
  };

  context.sourceGraph = buildSourceGraph(context.repoPath);
  context.sources = context.sourceGraph.sources;

  // Detect all agent instruction files present in the repo
  for (const [formatName, formatInfo] of Object.entries(AGENT_FORMATS)) {
    for (const filename of formatInfo.files) {
      const filePath = path.join(context.repoPath, filename);
      if (fs.existsSync(filePath)) {
        context.agentFiles.push({
          format: formatName,
          label: formatInfo.label,
          ...readMdFile(filePath, context.repoPath),
        });
      }
    }
  }

  // Select primary file based on --format flag or auto-detect.
  const primaryFile = selectPrimaryAgentFile(context.agentFiles, format);
  if (primaryFile) {
    context.claudeMd = primaryFile;
    context.detectedFormat = primaryFile.format;
  }

  // Read README.md
  const readmeMdPath = path.join(context.repoPath, 'README.md');
  if (fs.existsSync(readmeMdPath)) {
    context.readmeMd = readMdFile(readmeMdPath, context.repoPath);
  }

  // Check for .claude/ directory
  const claudeDirPath = path.join(context.repoPath, '.claude');
  if (fs.existsSync(claudeDirPath) && fs.statSync(claudeDirPath).isDirectory()) {
    context.claudeDir = claudeDirPath;

    // Read rule files from .claude/rules/
    const rulesDir = path.join(claudeDirPath, 'rules');
    if (fs.existsSync(rulesDir) && fs.statSync(rulesDir).isDirectory()) {
      const files = readdirRecursive(rulesDir);
      for (const filePath of files) {
        if (filePath.endsWith('.md')) {
          const content = fs.readFileSync(filePath, 'utf8');
          const relativePath = path.relative(context.repoPath, filePath);
          const parsed = parseRuleFile(content);
          context.ruleFiles.push({
            path: filePath,
            relativePath,
            name: path.basename(filePath, '.md'),
            content,
            lines: content.split('\n'),
            lineCount: content.split('\n').length,
            frontmatter: parsed.frontmatter,
            body: parsed.body,
          });
        }
      }
    }
  }

  // Monorepo: discover CLAUDE.md files in subdirectories
  if (recursive) {
    context.subprojects = discoverSubprojects(context.repoPath, depth, format);
  }

  return context;
}

/**
 * Reads a markdown file and returns a structured object.
 */
function readMdFile(filePath, repoPath) {
  const content = fs.readFileSync(filePath, 'utf8');
  return {
    path: filePath,
    relativePath: path.relative(repoPath, filePath),
    content,
    lines: content.split('\n'),
    lineCount: content.split('\n').length,
  };
}

/**
 * Discovers subdirectories that contain their own agent instruction files.
 * Supports configurable depth and detects workspaces from package.json/pnpm-workspace.yaml/Cargo.toml.
 */
function discoverSubprojects(repoPath, maxDepth, format = 'auto') {
  // First try workspace-aware discovery
  const workspaceDirs = detectWorkspaces(repoPath);
  if (workspaceDirs.length > 0) {
    const subprojects = [];
    for (const dir of workspaceDirs) {
      const agentFile = findPrimaryAgentFile(dir, format);
      if (agentFile) {
        subprojects.push({
          name: path.basename(dir),
          path: dir,
          relativePath: path.relative(repoPath, dir),
          context: parseRepo(dir, { recursive: false, format }),
        });
      }
    }
    return subprojects;
  }

  // Fall back to directory scanning with configurable depth
  return scanForSubprojects(repoPath, repoPath, maxDepth, 0, format);
}

function scanForSubprojects(rootPath, currentPath, maxDepth, currentDepth, format) {
  if (currentDepth >= maxDepth) return [];
  const subprojects = [];
  try {
    const entries = fs.readdirSync(currentPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;

      const subPath = path.join(currentPath, entry.name);
      const agentFile = findPrimaryAgentFile(subPath, format);
      if (agentFile) {
        subprojects.push({
          name: entry.name,
          path: subPath,
          relativePath: path.relative(rootPath, subPath),
          context: parseRepo(subPath, { recursive: false, format }),
        });
      }

      // Recurse deeper
      if (currentDepth + 1 < maxDepth) {
        subprojects.push(...scanForSubprojects(rootPath, subPath, maxDepth, currentDepth + 1, format));
      }
    }
  } catch (err) {
    // Silently skip unreadable directories
  }
  return subprojects;
}

function selectPrimaryAgentFile(agentFiles, format) {
  for (const fmtName of getFormatSearchOrder(format)) {
    const match = agentFiles.find((f) => f.format === fmtName);
    if (match) return match;
  }
  return null;
}

function findPrimaryAgentFile(repoPath, format = 'auto') {
  for (const fmtName of getFormatSearchOrder(format)) {
    const formatInfo = AGENT_FORMATS[fmtName];
    if (!formatInfo) continue;
    for (const filename of formatInfo.files) {
      const filePath = path.join(repoPath, filename);
      if (fs.existsSync(filePath)) {
        return { format: fmtName, filePath };
      }
    }
  }
  return null;
}

function getFormatSearchOrder(format) {
  if (format && format !== 'auto') {
    return AGENT_FORMATS[format] ? [format] : [];
  }
  return AUTO_DETECT_ORDER;
}

/**
 * Detects workspace member directories from common monorepo config files.
 */
function detectWorkspaces(repoPath) {
  const dirs = [];

  // npm/yarn workspaces from package.json
  const pkgPath = path.join(repoPath, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const workspaces = Array.isArray(pkg.workspaces) ? pkg.workspaces :
        (pkg.workspaces && Array.isArray(pkg.workspaces.packages)) ? pkg.workspaces.packages : [];
      for (const pattern of workspaces) {
        // Simple glob: packages/* -> list directories in packages/
        const clean = pattern.replace(/\/\*$/, '');
        const dirPath = path.join(repoPath, clean);
        if (fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()) {
          if (pattern.endsWith('/*')) {
            const entries = fs.readdirSync(dirPath, { withFileTypes: true });
            for (const entry of entries) {
              if (entry.isDirectory() && !entry.name.startsWith('.')) {
                dirs.push(path.join(dirPath, entry.name));
              }
            }
          } else {
            dirs.push(dirPath);
          }
        }
      }
    } catch (err) {
      // Ignore parse errors
    }
  }

  // pnpm-workspace.yaml (simple detection without YAML parser)
  const pnpmWs = path.join(repoPath, 'pnpm-workspace.yaml');
  if (fs.existsSync(pnpmWs) && dirs.length === 0) {
    try {
      const content = fs.readFileSync(pnpmWs, 'utf8');
      const matches = content.match(/-\s+['"]?([^'"#\n]+)/g);
      if (matches) {
        for (const m of matches) {
          const pattern = m.replace(/^-\s+['"]?/, '').replace(/['"]?\s*$/, '').trim();
          const clean = pattern.replace(/\/\*$/, '');
          const dirPath = path.join(repoPath, clean);
          if (fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()) {
            if (pattern.endsWith('/*')) {
              const entries = fs.readdirSync(dirPath, { withFileTypes: true });
              for (const entry of entries) {
                if (entry.isDirectory() && !entry.name.startsWith('.')) {
                  dirs.push(path.join(dirPath, entry.name));
                }
              }
            } else {
              dirs.push(dirPath);
            }
          }
        }
      }
    } catch (err) {
      // Ignore
    }
  }

  return dirs;
}

/**
 * Recursively reads all files in a directory.
 */
function readdirRecursive(dirPath) {
  const results = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...readdirRecursive(fullPath));
    } else {
      results.push(fullPath);
    }
  }
  return results;
}

/**
 * Parses a rule file, extracting optional YAML frontmatter.
 */
function parseRuleFile(content) {
  const result = { frontmatter: null, body: content };

  if (content.startsWith('---')) {
    const endIndex = content.indexOf('---', 3);
    if (endIndex !== -1) {
      const fmBlock = content.substring(3, endIndex).trim();
      result.body = content.substring(endIndex + 3).trim();
      result.frontmatter = {};

      // Simple YAML-like key: value parsing (no external deps)
      for (const line of fmBlock.split('\n')) {
        const colonIdx = line.indexOf(':');
        if (colonIdx !== -1) {
          const key = line.substring(0, colonIdx).trim();
          const value = line.substring(colonIdx + 1).trim();
          result.frontmatter[key] = value;
        }
      }
    }
  }

  return result;
}

/**
 * Identifies lines that are inside fenced code blocks.
 * Returns a Set of 0-based line indices.
 */
function getCodeBlockLines(content) {
  const lines = content.split('\n');
  const codeLines = new Set();
  let inCodeBlock = false;

  for (let i = 0; i < lines.length; i++) {
    if (/^(\s*)```/.test(lines[i])) {
      codeLines.add(i);
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) {
      codeLines.add(i);
    }
  }

  return codeLines;
}

/**
 * Extracts bullet points from markdown content, skipping those inside code blocks.
 * Returns an array of { lineNumber, text } objects.
 */
function extractBullets(content) {
  const bullets = [];
  const lines = content.split('\n');
  const codeLines = getCodeBlockLines(content);

  for (let i = 0; i < lines.length; i++) {
    if (codeLines.has(i)) continue;

    const match = lines[i].match(/^(\s*[-*+])\s+(.+)/);
    if (match) {
      // Collect continuation lines (indented non-bullet lines following a bullet)
      let text = match[2];
      let j = i + 1;
      while (j < lines.length) {
        if (codeLines.has(j)) break;
        const contLine = lines[j];
        // Continuation: indented, not a new bullet, not blank
        if (contLine.match(/^\s+\S/) && !contLine.match(/^\s*[-*+]\s+/)) {
          text += ' ' + contLine.trim();
          j++;
        } else {
          break;
        }
      }
      bullets.push({ lineNumber: i + 1, text });
    }
  }
  return bullets;
}

module.exports = {
  parseRepo,
  extractBullets,
  parseRuleFile,
  getCodeBlockLines,
  AGENT_FORMATS,
  AUTO_DETECT_ORDER,
};
