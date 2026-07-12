'use strict';

const fs = require('fs');
const path = require('path');
const { AGENT_FORMATS } = require('./parser');

/**
 * Watches agent instruction files and .claude/ for changes and re-runs the linter.
 * Uses fs.watch (no external dependencies).
 */
function startWatch(repoPath, runLint) {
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
    }, 300);
  };

  // Watch supported agent instruction files
  for (const formatInfo of Object.values(AGENT_FORMATS)) {
    for (const filename of formatInfo.files) {
      const agentFilePath = path.join(repoPath, filename);
      if (fs.existsSync(agentFilePath)) {
        try {
          const w = fs.watch(agentFilePath, debouncedRun);
          watchers.push(w);
        } catch (err) {
          // Fall back silently
        }
      }
    }
  }

  // Watch README.md
  const readmePath = path.join(repoPath, 'README.md');
  if (fs.existsSync(readmePath)) {
    try {
      const w = fs.watch(readmePath, debouncedRun);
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

  // Watch config file
  const configFiles = ['.claude-lint.json', '.claude-lint.js', 'claude-lint.config.json'];
  for (const file of configFiles) {
    const configPath = path.join(repoPath, file);
    if (fs.existsSync(configPath)) {
      try {
        const w = fs.watch(configPath, debouncedRun);
        watchers.push(w);
      } catch (err) {
        // Fall back silently
      }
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
