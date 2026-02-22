#!/usr/bin/env node
'use strict';

const path = require('path');
const { parseRepo } = require('./lib/parser');
const { score } = require('./lib/scorer');
const { formatTerminal, formatJSON, formatSARIF, formatMarkdown } = require('./lib/reporter');
const { loadConfig } = require('./lib/config');
const { applyFixes, writeFixed } = require('./lib/fixer');
const { saveBaseline, loadBaseline, compareBaseline, formatBaselineDiff } = require('./lib/baseline');
const { initProject, generateCITemplate, getCITemplateFilename } = require('./lib/init');
const { formatExplanation, listRules } = require('./lib/explain');
const { startWatch } = require('./lib/watch');
const { startLSP } = require('./lib/lsp');
const { getChangedLines, filterByDiff } = require('./lib/diff');
const { appendHistory, loadHistory, formatHistory } = require('./lib/history');

function main() {
  const args = process.argv.slice(2);

  let repoPath = '.';
  let jsonOutput = false;
  let sarifOutput = false;
  let verbose = false;
  let fix = false;
  let dryRun = false;
  let failUnder = null;
  let customRulesDir = null;
  let recursive = false;
  let depth = 1;
  let baselineSave = false;
  let baselineCompare = false;
  let doInit = false;
  let explainRule = null;
  let doWatch = false;
  let doLsp = false;
  let githubComment = false;
  let diffBase = null;
  let format = 'auto';
  let markdownOutput = false;
  let historySave = false;
  let historyShow = false;
  let ciProvider = null;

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
    } else if (arg === '--dry-run') {
      dryRun = true;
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
        console.error('Error: --rules-dir requires a path or package name argument');
        process.exit(1);
      }
    } else if (arg === '--recursive' || arg === '-r') {
      recursive = true;
    } else if (arg === '--depth') {
      depth = parseInt(args[++i], 10);
      if (isNaN(depth) || depth < 1) {
        console.error('Error: --depth requires a positive number');
        process.exit(1);
      }
    } else if (arg === '--baseline-save') {
      baselineSave = true;
    } else if (arg === '--baseline-compare') {
      baselineCompare = true;
    } else if (arg === '--init') {
      doInit = true;
    } else if (arg === '--explain') {
      explainRule = args[++i];
      if (!explainRule) {
        console.log(listRules());
        process.exit(0);
      }
    } else if (arg === '--watch' || arg === '-w') {
      doWatch = true;
    } else if (arg === '--lsp') {
      doLsp = true;
    } else if (arg === '--github-comment') {
      githubComment = true;
    } else if (arg === '--diff') {
      diffBase = args[++i];
      if (!diffBase) {
        console.error('Error: --diff requires a git ref argument (e.g., main, HEAD~1)');
        process.exit(1);
      }
    } else if (arg === '--format') {
      format = args[++i];
      if (!format || !['auto', 'claude', 'cursorrules', 'copilot', 'windsurf'].includes(format)) {
        console.error('Error: --format must be one of: auto, claude, cursorrules, copilot, windsurf');
        process.exit(1);
      }
    } else if (arg === '--markdown') {
      markdownOutput = true;
    } else if (arg === '--history-save') {
      historySave = true;
    } else if (arg === '--history-show') {
      historyShow = true;
    } else if (arg === '--ci') {
      ciProvider = args[++i];
      if (!ciProvider || !['github', 'gitlab', 'bitbucket', 'circle'].includes(ciProvider)) {
        console.error('Error: --ci must be one of: github, gitlab, bitbucket, circle');
        process.exit(1);
      }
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

  // Handle --lsp
  if (doLsp) {
    startLSP();
    return;
  }

  // Handle --explain
  if (explainRule) {
    console.log(formatExplanation(explainRule));
    process.exit(0);
  }

  // Handle --init
  if (doInit) {
    const result = initProject(repoPath);
    if (result.created) {
      console.log(`\x1b[32m✓\x1b[0m ${result.message}`);
      console.log(`  Run \x1b[1mclaude-md-lint ${repoPath === process.cwd() ? '.' : repoPath}\x1b[0m to check your score.`);
    } else {
      console.error(`\x1b[33m⚠\x1b[0m ${result.message}`);
    }
    // Also generate CI template if --ci was specified with --init
    if (ciProvider) {
      const template = generateCITemplate(ciProvider);
      const filename = getCITemplateFilename(ciProvider);
      if (template && filename) {
        const ciPath = path.join(repoPath, filename);
        const fs = require('fs');
        fs.mkdirSync(path.dirname(ciPath), { recursive: true });
        fs.writeFileSync(ciPath, template, 'utf8');
        console.log(`\x1b[32m✓\x1b[0m Generated CI template: ${filename}`);
      }
    }
    process.exit(result.created ? 0 : 1);
  }

  // Handle standalone --ci (without --init)
  if (ciProvider && !doInit) {
    const template = generateCITemplate(ciProvider);
    const filename = getCITemplateFilename(ciProvider);
    if (template && filename) {
      const ciPath = path.join(repoPath, filename);
      const fs = require('fs');
      fs.mkdirSync(path.dirname(ciPath), { recursive: true });
      fs.writeFileSync(ciPath, template, 'utf8');
      console.log(`\x1b[32m✓\x1b[0m Generated CI template: ${filename}`);
    } else {
      console.error(`\x1b[31mError:\x1b[0m Unknown CI provider: ${ciProvider}`);
    }
    process.exit(0);
  }

  // Handle --history-show
  if (historyShow) {
    const history = loadHistory(repoPath);
    console.log(formatHistory(history));
    process.exit(0);
  }

  // Handle --watch
  if (doWatch) {
    startWatch(repoPath, () => {
      runLint(repoPath, { jsonOutput, sarifOutput, markdownOutput, verbose, fix, dryRun, failUnder, customRulesDir, recursive, depth, baselineSave, baselineCompare, githubComment, diffBase, format, historySave });
    });
    return;
  }

  // Normal lint run
  runLint(repoPath, { jsonOutput, sarifOutput, markdownOutput, verbose, fix, dryRun, failUnder, customRulesDir, recursive, depth, baselineSave, baselineCompare, githubComment, diffBase, format, historySave });
}

function runLint(repoPath, opts) {
  const { jsonOutput, sarifOutput, markdownOutput, verbose, fix, dryRun, failUnder, customRulesDir, recursive, depth, baselineSave, baselineCompare, githubComment, diffBase, format, historySave } = opts;

  // Load config
  const config = loadConfig(repoPath);

  // Parse the repository with format support
  const context = parseRepo(repoPath, { recursive, depth, format: format || 'auto' });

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

  // Handle --fix (with optional --dry-run)
  if (fix) {
    const fixResult = applyFixes(context, scorecard.results);
    if (fixResult.fixes.length > 0) {
      if (dryRun) {
        console.log(`\x1b[36m[dry-run]\x1b[0m Would apply ${fixResult.fixes.length} fix(es):`);
        for (const f of fixResult.fixes) {
          console.log(`  - ${f.rule}: ${f.description}`);
          if (f.extractedFiles) {
            for (const ef of f.extractedFiles) {
              console.log(`    → .claude/rules/${ef.name}`);
            }
          }
        }
        // Show diff
        const originalLines = context.claudeMd.content.split('\n');
        const fixedLines = fixResult.content.split('\n');
        const diff = simpleDiff(originalLines, fixedLines);
        if (diff.length > 0) {
          console.log(`\n\x1b[1mDiff:\x1b[0m`);
          for (const line of diff) {
            console.log(line);
          }
        }
      } else {
        writeFixed(context, fixResult.content, fixResult.fixes);
        console.log(`\x1b[32m✓\x1b[0m Applied ${fixResult.fixes.length} fix(es):`);
        for (const f of fixResult.fixes) {
          console.log(`  - ${f.rule}: ${f.description}`);
          if (f.extractedFiles) {
            for (const ef of f.extractedFiles) {
              console.log(`    → .claude/rules/${ef.name}`);
            }
          }
        }
        console.log('\nRe-run claude-md-lint to see updated score.');
      }
    } else {
      console.log('\x1b[2mNo automatic fixes available.\x1b[0m');
    }
    return;
  }

  // Apply diff filtering if --diff was specified
  if (diffBase && context.claudeMd) {
    const changedLines = getChangedLines(repoPath, diffBase, context.claudeMd.path);
    if (changedLines === null) {
      if (!jsonOutput && !sarifOutput) {
        console.error(`\x1b[33m⚠\x1b[0m Could not compute diff against "${diffBase}" (is this a git repo?)`);
      }
    } else {
      const filtered = filterByDiff(scorecard, changedLines);
      filtered.diffBase = diffBase;
      Object.assign(scorecard, filtered);
    }
  }

  // Output results
  if (sarifOutput) {
    console.log(formatSARIF(scorecard, repoPath));
    // Also print human-readable report to stderr so CI logs show the scorecard
    process.stderr.write(formatTerminal(scorecard, { verbose }) + '\n');
  } else if (jsonOutput) {
    console.log(formatJSON(scorecard));
  } else if (markdownOutput) {
    console.log(formatMarkdown(scorecard));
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

  // GitHub PR comment
  if (githubComment) {
    postGithubComment(scorecard);
  }

  // Save baseline if requested
  if (baselineSave) {
    const baselinePath = saveBaseline(repoPath, scorecard);
    if (!jsonOutput && !sarifOutput && !markdownOutput) {
      console.log(`\x1b[32m✓\x1b[0m Baseline saved to ${path.relative(repoPath, baselinePath)}`);
    }
  }

  // Save history if requested
  if (historySave) {
    const historyPath = appendHistory(repoPath, scorecard);
    if (!jsonOutput && !sarifOutput && !markdownOutput) {
      console.log(`\x1b[32m✓\x1b[0m Score appended to ${path.relative(repoPath, historyPath)}`);
    }
  }

  // Exit code logic
  if (failUnder !== null && scorecard.score < failUnder) {
    process.exit(2);
  } else if (scorecard.grade === 'F') {
    process.exit(2);
  }
}

/**
 * Posts the scorecard as a GitHub PR comment using the gh CLI.
 */
function postGithubComment(scorecard) {
  const { execSync } = require('child_process');

  const failedRules = scorecard.results.filter((r) => r.status !== 'pass');
  const lines = [
    `## claude-md-lint: ${scorecard.grade} (${scorecard.score}/100)`,
    '',
    '| Rule | Score | Status |',
    '|------|-------|--------|',
  ];

  for (const r of scorecard.results) {
    const icon = r.status === 'pass' ? ':white_check_mark:' : r.status === 'warn' ? ':warning:' : ':x:';
    lines.push(`| ${r.name} | ${r.score}/${r.maxPoints} | ${icon} |`);
  }

  if (scorecard.suggestions.length > 0) {
    lines.push('', '**Top suggestions:**');
    for (const s of scorecard.suggestions) {
      lines.push(`- **${s.rule}** (+${s.impact} pts): ${s.suggestion}`);
    }
  }

  const body = lines.join('\n');

  try {
    // Detect current PR number
    const prNumber = execSync('gh pr view --json number -q .number 2>/dev/null', { encoding: 'utf8' }).trim();
    if (prNumber) {
      execSync(`gh pr comment ${prNumber} --body ${JSON.stringify(body)}`, { encoding: 'utf8' });
      console.log(`\x1b[32m✓\x1b[0m Posted scorecard comment to PR #${prNumber}`);
    } else {
      console.error('\x1b[33m⚠\x1b[0m No PR found for current branch. Skipping --github-comment.');
    }
  } catch (err) {
    console.error(`\x1b[33m⚠\x1b[0m Failed to post GitHub comment: ${err.message}`);
    console.error('  Make sure the `gh` CLI is installed and authenticated.');
  }
}

/**
 * Simple line-by-line diff for dry-run output.
 */
function simpleDiff(originalLines, fixedLines) {
  const output = [];
  const maxLen = Math.max(originalLines.length, fixedLines.length);

  for (let i = 0; i < maxLen; i++) {
    const orig = originalLines[i];
    const fixed = fixedLines[i];

    if (orig === undefined) {
      output.push(`\x1b[32m+ ${fixed}\x1b[0m`);
    } else if (fixed === undefined) {
      output.push(`\x1b[31m- ${orig}\x1b[0m`);
    } else if (orig !== fixed) {
      output.push(`\x1b[31m- ${orig}\x1b[0m`);
      output.push(`\x1b[32m+ ${fixed}\x1b[0m`);
    }
  }

  return output;
}

function printHelp() {
  console.log(`
claude-md-lint — Lint and score CLAUDE.md documentation architecture

Usage:
  claude-md-lint [path-to-repo] [options]

Options:
  --json              Output results as JSON
  --sarif             Output results as SARIF (for GitHub Code Scanning)
  --markdown          Output results as portable Markdown
  --verbose, -v       Show specific lines triggering each warning
  --fix               Automatically fix common issues in CLAUDE.md
  --dry-run           With --fix, show what would change without writing
  --fail-under <N>    Exit with code 2 if score is below N (0-100)
  --diff <ref>        Only report violations on lines changed since <ref>
  --format <fmt>      Agent config format: auto, claude, cursorrules, copilot, windsurf
  --rules-dir <path>  Load additional custom rules (directory or npm package)
  --recursive, -r     Discover and lint CLAUDE.md files in subdirectories
  --depth <N>         Max depth for recursive discovery (default: 1)
  --baseline-save     Save current score as baseline for future comparison
  --baseline-compare  Compare current score against saved baseline
  --history-save      Append current score to trend history
  --history-show      Display score trend history with sparkline
  --init              Generate a CLAUDE.md scaffold based on project detection
  --ci <provider>     Generate CI template (github, gitlab, bitbucket, circle)
  --explain <rule>    Show detailed explanation of a rule (omit name to list all)
  --watch, -w         Watch for changes and re-lint automatically
  --lsp               Start as a Language Server Protocol server
  --github-comment    Post scorecard as a GitHub PR comment (requires gh CLI)
  -h, --help          Show this help message

Config:
  Supports "extends" in .claude-lint.json for shareable presets:
    { "extends": "strict" }         # Built-in: strict, relaxed, recommended
    { "extends": "./team-config.json" }  # File path
    { "extends": ["strict", "./overrides.json"] }  # Multiple

Examples:
  npx claude-md-lint                              # Lint current directory
  npx claude-md-lint ./my-project                 # Lint specific directory
  npx claude-md-lint --json                       # JSON output for CI
  npx claude-md-lint --sarif                      # SARIF for GitHub
  npx claude-md-lint --markdown                   # Markdown for PRs/wikis
  npx claude-md-lint --fix                        # Auto-fix common issues
  npx claude-md-lint --fix --dry-run              # Preview fixes
  npx claude-md-lint --fail-under 90              # CI score gate
  npx claude-md-lint --diff main                  # Only lint changed lines
  npx claude-md-lint --diff HEAD~1                # Diff against last commit
  npx claude-md-lint --format cursorrules .       # Lint .cursorrules file
  npx claude-md-lint --rules-dir ./my-rules       # Custom rules
  npx claude-md-lint --recursive --depth 3        # Deep monorepo scan
  npx claude-md-lint --history-save               # Record score to history
  npx claude-md-lint --history-show               # View score trend
  npx claude-md-lint --init                       # Generate CLAUDE.md
  npx claude-md-lint --init --ci gitlab           # Generate CLAUDE.md + CI
  npx claude-md-lint --ci github                  # Generate CI template only
  npx claude-md-lint --explain instruction-signaling  # Rule docs
  npx claude-md-lint --watch                      # Watch mode
  npx claude-md-lint --lsp                        # LSP server
  npx claude-md-lint --github-comment             # PR comment
`);
}

main();
