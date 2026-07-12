'use strict';

const fs = require('fs');
const path = require('path');
const { AGENT_FORMATS } = require('./parser');

/**
 * Watches agent instruction files and .claude/ for changes and re-runs the linter.
 * Uses fs.watch (no external dependencies).
 */
function startWatch(repoPath, runLint, options = {}) {
  const debounceMs = options.debounceMs != null ? options.debounceMs : 300;
  const watchers = [];
  let debounceTimer = null;

  const debouncedRun = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      console.clear();
      console.log(`\x1b[2m[${new Date().toLocaleTimeString()}] Change detected, re-linting...\x1b[0m\n`);
      try {
        runLint();
      } catch (err) {
        console.error(`\x1b[31mError during lint: ${err.message}\x1b[0m`);
      }
    }, debounceMs);
  };

  // Group watch targets by parent directory. Watching a file path directly
  // binds fs.watch to its inode, which dies on editors' atomic saves
  // (write-temp-then-rename replaces the inode) — after the first such save
  // the watcher silently stops firing. Watching the parent directory keeps
  // events flowing across replacements and also picks up watched files
  // created after startup.
  const dirTargets = new Map(); // absolute dir path -> Set of basenames

  const addTarget = (relFile) => {
    const filePath = path.join(repoPath, relFile);
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) return;
    if (!dirTargets.has(dir)) dirTargets.set(dir, new Set());
    dirTargets.get(dir).add(path.basename(filePath));
  };

  // Supported agent instruction files
  for (const formatInfo of Object.values(AGENT_FORMATS)) {
    for (const filename of formatInfo.files) {
      addTarget(filename);
    }
  }

  // README.md
  addTarget('README.md');

  // Config files
  const configFiles = ['.claude-lint.json', '.claude-lint.js', 'claude-lint.config.json'];
  for (const file of configFiles) {
    addTarget(file);
  }

  for (const [dir, names] of dirTargets) {
    try {
      const w = fs.watch(dir, (eventType, filename) => {
        // filename can be null on some platforms; re-lint in that case
        // rather than miss a change to a watched file.
        if (filename == null || names.has(String(filename))) debouncedRun();
      });
      watchers.push(w);
    } catch (err) {
      // Fall back silently
    }
  }

  // Watch .claude/ directory
  const claudeDir = path.join(repoPath, '.claude');
  if (fs.existsSync(claudeDir)) {
    try {
      const w = fs.watch(claudeDir, { recursive: true }, debouncedRun);
      watchers.push(w);
    } catch (err) {
      // Fall back silently — recursive watch not supported everywhere
    }
  }

  console.log(`\x1b[1m\x1b[36mclaude-md-lint\x1b[0m watching for changes in ${repoPath}`);
  console.log(`\x1b[2mPress Ctrl+C to stop\x1b[0m\n`);

  // Run once immediately
  try {
    runLint();
  } catch (err) {
    console.error(`\x1b[31mError during initial lint: ${err.message}\x1b[0m`);
  }

  // Keep process alive
  const keepAlive = setInterval(() => {}, 1 << 30);

  // Cleanup on exit
  const cleanup = () => {
    clearInterval(keepAlive);
    for (const w of watchers) {
      try { w.close(); } catch (e) { /* ignore */ }
    }
  };

  process.on('SIGINT', () => { cleanup(); process.exit(0); });
  process.on('SIGTERM', () => { cleanup(); process.exit(0); });

  return { watchers, cleanup };
}

module.exports = { startWatch };
