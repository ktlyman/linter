'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { getCodeBlockLines } = require('../parser');
const { resolveInsideRepo } = require('../path-utils');
const { detail } = require('../rule-utils');

const PATH_PATTERNS = [
  /`([^`]+\.[a-zA-Z]{1,10})`/g,
  /`([^`]+\/)`/g,
  /`(\.\/[^`]+)`/g,
  /`(src\/[^`]+)`/g,
  /`(lib\/[^`]+)`/g,
  /`(test\/[^`]+)`/g,
  /`(tests\/[^`]+)`/g,
];

const SKIP_PATTERNS = [
  /^\$/, /^</, /^http/, /^@/, /^npm\s/, /^npx\s/, /^node\s/, /^cargo\s/, /^go\s/,
  /^python\s/, /^pip\s/, /^make\s/, /^git\s/, /^\*/, /^{/, /^\[/,
  /^pytest/, /^eslint/, /^prettier/, /^tsc/, /^ruff/, /^jest/, /^vitest/,
];

// A backticked dotted token WITHOUT a path separator is only treated as a
// file reference when it ends in a plausible file extension. Otherwise it is
// an identifier — a hostname (`api.github.com`, `host.tail1234.ts.net`), a
// git config key (`user.email`), or a package name (`socket.io`) — not a path.
const KNOWN_FILE_EXTENSIONS = new Set([
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'json', 'md', 'markdown', 'txt',
  'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'sh', 'bash', 'zsh', 'ps1',
  'bat', 'py', 'rb', 'go', 'rs', 'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'php',
  'html', 'htm', 'css', 'scss', 'less', 'xml', 'svg', 'png', 'jpg', 'jpeg',
  'gif', 'ico', 'pdf', 'csv', 'tsv', 'sql', 'lock', 'env', 'vue', 'svelte',
  'proto', 'graphql', 'tf', 'gitignore', 'gitattributes', 'editorconfig',
  'npmrc', 'nvmrc', 'dockerignore', 'prettierrc', 'eslintrc', 'babelrc',
]);

function isNonPathIdentifier(ref) {
  if (ref.includes('/')) return false;
  const labels = ref.split('.').filter(Boolean);
  if (labels.length === 0) return true;
  const ext = labels[labels.length - 1].toLowerCase();
  return !KNOWN_FILE_EXTENSIONS.has(ext);
}

// Bounded breadth-first search for a filename anywhere in the repo. Capped
// on directories visited so a pathological tree cannot stall the gate;
// hidden dirs and node_modules are skipped like the rest of the linter.
function existsAnywhereInRepo(repoPath, filename) {
  const queue = [repoPath];
  let visited = 0;
  while (queue.length > 0 && visited < 500) {
    const dir = queue.shift();
    visited++;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === filename) return true;
      if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
        queue.push(path.join(dir, entry.name));
      }
    }
  }
  return false;
}

module.exports = {
  name: 'link-path-validation',
  description: 'Verify that file/directory paths mentioned in the primary instruction file exist inside the repo',
  severity: 'warning',
  maxPoints: 5,

  check(context) {
    if (!context.claudeMd || typeof context.claudeMd.content !== 'string') {
      return { passed: false, score: 0, message: 'No agent instruction file found', details: [] };
    }

    const lines = context.claudeMd.lines;
    const codeLines = getCodeBlockLines(context.claudeMd.content);
    // Machine-scope files (a user-level contract like ~/Projects/CLAUDE.md)
    // legitimately reference home and absolute paths; those are validated
    // for existence instead of being flagged as escapes. Repo scope keeps
    // the containment requirement — linted content is untrusted there.
    const machineScope = context.scope === 'machine';
    const broken = [];
    const valid = [];

    for (let i = 0; i < lines.length; i++) {
      if (codeLines.has(i)) continue;
      const line = lines[i];

      for (const pattern of PATH_PATTERNS) {
        pattern.lastIndex = 0;
        let match;
        while ((match = pattern.exec(line)) !== null) {
          const ref = match[1].replace(/\/$/, '');
          if (SKIP_PATTERNS.some((p) => p.test(ref))) continue;
          if (ref.length < 2 || ref.includes(' ') && !ref.startsWith('./')) continue;
          if (!ref.includes('/') && !ref.includes('.')) continue;
          if (isNonPathIdentifier(ref)) continue;
          // Template references ("eval/acceptance/<pkg>.sh", "docs/{name}.md")
          // describe a convention, not a literal file — never flag them.
          if (/[<{][^/]*[>}]/.test(ref)) continue;

          const isHomeRef = ref === '~' || ref.startsWith('~/');
          let resolved;
          if (isHomeRef || path.isAbsolute(ref)) {
            if (!machineScope) {
              broken.push({ lineNumber: i + 1, ref, reason: 'escapes repository root' });
              continue;
            }
            resolved = isHomeRef ? path.join(os.homedir(), ref.slice(1)) : ref;
          } else {
            resolved = resolveInsideRepo(context.repoPath, ref);
            if (!resolved) {
              broken.push({ lineNumber: i + 1, ref, reason: 'escapes repository root' });
              continue;
            }
          }

          if (fs.existsSync(resolved)) {
            valid.push({ lineNumber: i + 1, ref });
          } else if (!ref.includes('/') && existsAnywhereInRepo(context.repoPath, ref)) {
            // A bare filename ("NOTES.md", "Makefile") is often a convention
            // reference ("write a NOTES.md in your package"): if the name
            // exists anywhere in the repo, the convention is real.
            valid.push({ lineNumber: i + 1, ref });
          } else {
            broken.push({ lineNumber: i + 1, ref });
          }
        }
      }
    }

    if (broken.length === 0) {
      const details = valid.length > 0
        ? [`All ${valid.length} referenced path(s) exist`]
        : ['No file/directory references found to validate'];
      return { passed: true, score: 5, message: 'All referenced paths are valid', details };
    }

    const details = broken.map((b) => detail(
      context.claudeMd,
      b.lineNumber,
      b.reason ? `Path ${b.reason}` : 'Path not found',
      b.ref
    ));

    return {
      passed: false,
      score: Math.max(0, 5 - broken.length),
      message: `Found ${broken.length} broken path reference(s)`,
      details,
    };
  },
};
