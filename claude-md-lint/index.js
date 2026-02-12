#!/usr/bin/env node
'use strict';

const path = require('path');
const { parseRepo } = require('./lib/parser');
const { score } = require('./lib/scorer');
const { formatTerminal, formatJSON } = require('./lib/reporter');

function main() {
  const args = process.argv.slice(2);

  let repoPath = '.';
  let jsonOutput = false;
  let verbose = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--json') {
      jsonOutput = true;
    } else if (arg === '--verbose' || arg === '-v') {
      verbose = true;
    } else if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else if (!arg.startsWith('-')) {
      repoPath = arg;
    } else {
      console.error(`Unknown flag: ${arg}`);
      printHelp();
      process.exit(1);
    }
  }

  repoPath = path.resolve(repoPath);

  // Parse the repository
  const context = parseRepo(repoPath);

  if (!context.claudeMd) {
    if (jsonOutput) {
      console.log(JSON.stringify({ error: 'No CLAUDE.md found', path: repoPath }));
    } else {
      console.error(`\x1b[31mError:\x1b[0m No CLAUDE.md found in ${repoPath}`);
      console.error('Create a CLAUDE.md file to get started.');
    }
    process.exit(1);
  }

  // Score the repository
  const scorecard = score(context);

  // Output results
  if (jsonOutput) {
    console.log(formatJSON(scorecard));
  } else {
    console.log(formatTerminal(scorecard, { verbose }));
  }

  // Exit with non-zero if grade is F
  if (scorecard.grade === 'F') {
    process.exit(2);
  }
}

function printHelp() {
  console.log(`
claude-md-lint — Lint and score CLAUDE.md documentation architecture

Usage:
  claude-md-lint [path-to-repo] [options]

Options:
  --json       Output results as JSON
  --verbose    Show specific lines triggering each warning
  -h, --help   Show this help message

Examples:
  npx claude-md-lint                  # Lint current directory
  npx claude-md-lint ./my-project     # Lint specific directory
  npx claude-md-lint --json           # JSON output
  npx claude-md-lint --verbose        # Show triggering lines
`);
}

main();
