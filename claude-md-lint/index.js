#!/usr/bin/env node
'use strict';

const path = require('path');
const { parseRepo } = require('./lib/parser');
const { score } = require('./lib/scorer');
const { formatTerminal, formatJSON, formatSARIF } = require('./lib/reporter');
const { loadConfig } = require('./lib/config');
const { applyFixes, writeFixed } = require('./lib/fixer');
const { saveBaseline, loadBaseline, compareBaseline, formatBaselineDiff } = require('./lib/baseline');
const { initProject } = require('./lib/init');

function main() {
  const args = process.argv.slice(2);

  let repoPath = '.';
  let jsonOutput = false;
  let sarifOutput = false;
  let verbose = false;
  let fix = false;
  let failUnder = null;
  let customRulesDir = null;
  let recursive = false;
  let baselineSave = false;
  let baselineCompare = false;
  let doInit = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--json') {
      jsonOutput = true;
    } else if (arg === '--sarif') {
      sarifOutput = true;
    } else if (arg === '--verbose' || arg === '-v') {
      verbose = true;
    } else if (arg === '--fix') {
      fix = true;
    } else if (arg === '--fail-under') {
      const next = args[++i];
      failUnder = parseInt(next, 10);
      if (isNaN(failUnder) || failUnder < 0 || failUnder > 100) {
        console.error('Error: --fail-under requires a number between 0 and 100');
        process.exit(1);
      }
    } else if (arg === '--rules-dir') {
      customRulesDir = args[++i];
      if (!customRulesDir) {
        console.error('Error: --rules-dir requires a path argument');
        process.exit(1);
      }
    } else if (arg === '--recursive' || arg === '-r') {
      recursive = true;
    } else if (arg === '--baseline-save') {
      baselineSave = true;
    } else if (arg === '--baseline-compare') {
      baselineCompare = true;
    } else if (arg === '--init') {
      doInit = true;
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

  // Handle --init
  if (doInit) {
    const result = initProject(repoPath);
    if (result.created) {
      console.log(`\x1b[32m✓\x1b[0m ${result.message}`);
      console.log(`  Run \x1b[1mclaude-md-lint ${repoPath === process.cwd() ? '.' : repoPath}\x1b[0m to check your score.`);
    } else {
      console.error(`\x1b[33m⚠\x1b[0m ${result.message}`);
    }
    process.exit(result.created ? 0 : 1);
  }

  // Load config
  const config = loadConfig(repoPath);

  // Parse the repository
  const context = parseRepo(repoPath, { recursive });

  if (!context.claudeMd) {
    if (jsonOutput) {
      console.log(JSON.stringify({ error: 'No CLAUDE.md found', path: repoPath }));
    } else {
      console.error(`\x1b[31mError:\x1b[0m No CLAUDE.md found in ${repoPath}`);
      console.error('Create a CLAUDE.md file to get started, or run: claude-md-lint --init');
    }
    process.exit(1);
  }

  // Score the repository
  const scorecard = score(context, { config, customRulesDir });

  // Handle --fix
  if (fix) {
    const fixResult = applyFixes(context, scorecard.results);
    if (fixResult.fixes.length > 0) {
      writeFixed(context, fixResult.content);
      console.log(`\x1b[32m✓\x1b[0m Applied ${fixResult.fixes.length} fix(es):`);
      for (const f of fixResult.fixes) {
        console.log(`  - ${f.rule}: ${f.description}`);
      }
      console.log('\nRe-run claude-md-lint to see updated score.');
    } else {
      console.log('\x1b[2mNo automatic fixes available.\x1b[0m');
    }
    return;
  }

  // Output results
  if (sarifOutput) {
    console.log(formatSARIF(scorecard, repoPath));
  } else if (jsonOutput) {
    console.log(formatJSON(scorecard));
  } else {
    console.log(formatTerminal(scorecard, { verbose }));

    // Baseline comparison
    if (baselineCompare) {
      const baseline = loadBaseline(repoPath);
      if (baseline) {
        const diff = compareBaseline(scorecard, baseline);
        console.log(formatBaselineDiff(diff));
      } else {
        console.log('\x1b[33m⚠\x1b[0m No baseline found. Run with --baseline-save first.');
      }
    }

    // Monorepo subproject summary
    if (recursive && context.subprojects.length > 0) {
      console.log(`\x1b[1m  Subprojects\x1b[0m`);
      console.log(`  ${'─'.repeat(52)}`);
      for (const sub of context.subprojects) {
        const subScorecard = score(sub.context, { config });
        const gradeColor = subScorecard.grade === 'A' || subScorecard.grade === 'B' ? '\x1b[32m' : subScorecard.grade === 'C' ? '\x1b[33m' : '\x1b[31m';
        console.log(`  ${gradeColor}${subScorecard.grade}\x1b[0m  \x1b[2m(${subScorecard.score}/100)\x1b[0m  ${sub.relativePath}/`);
      }
      console.log('');
    }
  }

  // Save baseline if requested
  if (baselineSave) {
    const baselinePath = saveBaseline(repoPath, scorecard);
    if (!jsonOutput && !sarifOutput) {
      console.log(`\x1b[32m✓\x1b[0m Baseline saved to ${path.relative(repoPath, baselinePath)}`);
    }
  }

  // Exit code logic
  if (failUnder !== null && scorecard.score < failUnder) {
    process.exit(2);
  } else if (scorecard.grade === 'F') {
    process.exit(2);
  }
}

function printHelp() {
  console.log(`
claude-md-lint — Lint and score CLAUDE.md documentation architecture

Usage:
  claude-md-lint [path-to-repo] [options]

Options:
  --json              Output results as JSON
  --sarif             Output results as SARIF (for GitHub Code Scanning)
  --verbose, -v       Show specific lines triggering each warning
  --fix               Automatically fix common issues in CLAUDE.md
  --fail-under <N>    Exit with code 2 if score is below N (0-100)
  --rules-dir <path>  Load additional custom rules from a directory
  --recursive, -r     Discover and lint CLAUDE.md files in subdirectories
  --baseline-save     Save current score as baseline for future comparison
  --baseline-compare  Compare current score against saved baseline
  --init              Generate a CLAUDE.md scaffold based on project detection
  -h, --help          Show this help message

Examples:
  npx claude-md-lint                          # Lint current directory
  npx claude-md-lint ./my-project             # Lint specific directory
  npx claude-md-lint --json                   # JSON output for CI
  npx claude-md-lint --sarif                  # SARIF output for GitHub
  npx claude-md-lint --fix                    # Auto-fix common issues
  npx claude-md-lint --fail-under 90          # Fail CI if score < 90
  npx claude-md-lint --rules-dir ./my-rules   # Use custom rules
  npx claude-md-lint --recursive              # Lint monorepo
  npx claude-md-lint --baseline-save          # Save score baseline
  npx claude-md-lint --baseline-compare       # Compare to baseline
  npx claude-md-lint --init                   # Generate CLAUDE.md
`);
}

main();
