'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Reads and parses the .claude/ directory structure and CLAUDE.md files
 * for a given repository path. Supports recursive discovery for monorepos.
 */
function parseRepo(repoPath, options = {}) {
  const { recursive = false } = options;

  const context = {
    repoPath: path.resolve(repoPath),
    claudeMd: null,
    readmeMd: null,
    claudeDir: null,
    ruleFiles: [],
    subprojects: [],
  };

  // Read root CLAUDE.md
  const claudeMdPath = path.join(context.repoPath, 'CLAUDE.md');
  if (fs.existsSync(claudeMdPath)) {
    context.claudeMd = readMdFile(claudeMdPath, context.repoPath);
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
    context.subprojects = discoverSubprojects(context.repoPath);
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
 * Discovers subdirectories that contain their own CLAUDE.md files (one level deep).
 */
function discoverSubprojects(repoPath) {
  const subprojects = [];
  try {
    const entries = fs.readdirSync(repoPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;

      const subPath = path.join(repoPath, entry.name);
      const subClaudeMd = path.join(subPath, 'CLAUDE.md');
      if (fs.existsSync(subClaudeMd)) {
        subprojects.push({
          name: entry.name,
          path: subPath,
          relativePath: entry.name,
          context: parseRepo(subPath, { recursive: false }),
        });
      }
    }
  } catch (err) {
    // Silently skip unreadable directories
  }
  return subprojects;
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

module.exports = { parseRepo, extractBullets, parseRuleFile, getCodeBlockLines };
