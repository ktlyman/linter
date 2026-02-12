'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Reads and parses the .claude/ directory structure and CLAUDE.md files
 * for a given repository path.
 */
function parseRepo(repoPath) {
  const context = {
    repoPath: path.resolve(repoPath),
    claudeMd: null,
    readmeMd: null,
    claudeDir: null,
    ruleFiles: [],
  };

  // Read root CLAUDE.md
  const claudeMdPath = path.join(context.repoPath, 'CLAUDE.md');
  if (fs.existsSync(claudeMdPath)) {
    const content = fs.readFileSync(claudeMdPath, 'utf8');
    context.claudeMd = {
      path: claudeMdPath,
      relativePath: 'CLAUDE.md',
      content,
      lines: content.split('\n'),
      lineCount: content.split('\n').length,
    };
  }

  // Read README.md
  const readmeMdPath = path.join(context.repoPath, 'README.md');
  if (fs.existsSync(readmeMdPath)) {
    const content = fs.readFileSync(readmeMdPath, 'utf8');
    context.readmeMd = {
      path: readmeMdPath,
      relativePath: 'README.md',
      content,
      lines: content.split('\n'),
      lineCount: content.split('\n').length,
    };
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

  return context;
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
 * Extracts bullet points from markdown content.
 * Returns an array of { lineNumber, text } objects.
 */
function extractBullets(content) {
  const bullets = [];
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^(\s*[-*+])\s+(.+)/);
    if (match) {
      // Collect continuation lines (indented non-bullet lines following a bullet)
      let text = match[2];
      let j = i + 1;
      while (j < lines.length) {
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

module.exports = { parseRepo, extractBullets, parseRuleFile };
