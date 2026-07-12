'use strict';

const fs = require('fs');
const path = require('path');
const { getInstructionSources, detail, uniqueBy } = require('../rule-utils');

const MAX_POINTS = 10;

const COMMAND_SPAN = /`([^`\n]+)`/g;
const VALIDATION_COMMAND = /\b(npm|pnpm|yarn|node|npx|make|cargo|go|pytest|python\s+-m\s+pytest|just)\b/i;

module.exports = {
  name: 'validation-command-integrity',
  description: 'Verify validation commands are concrete, resolvable, and do not suppress failures',
  severity: 'error',
  category: 'correctness',
  maxPoints: MAX_POINTS,

  check(context) {
    const commands = extractCommands(context);
    if (commands.length === 0) {
      return {
        passed: true,
        score: MAX_POINTS,
        message: 'No validation command snippets found to verify',
        details: ['The validation-commands rule handles missing command coverage'],
      };
    }

    const issues = [];
    const packageScripts = readPackageScripts(context.repoPath);

    for (const command of commands) {
      const problem = validateCommand(command.text, context.repoPath, packageScripts);
      if (problem) {
        issues.push({ ...command, problem });
      }
    }

    const uniqueIssues = uniqueBy(issues, (issue) => `${issue.source.relativePath}:${issue.lineNumber}:${issue.text}:${issue.problem}`);
    if (uniqueIssues.length === 0) {
      return {
        passed: true,
        score: MAX_POINTS,
        message: `Verified ${commands.length} validation command snippet(s)`,
        details: [`Checked ${commands.length} command snippet(s) for stale scripts, missing files, and failure suppression`],
      };
    }

    return {
      passed: false,
      score: Math.max(0, MAX_POINTS - uniqueIssues.length * 2),
      message: `Found ${uniqueIssues.length} validation command integrity issue(s)`,
      details: uniqueIssues.map((issue) => detail(
        issue.source,
        issue.lineNumber,
        issue.problem,
        issue.text
      )),
    };
  },
};

function extractCommands(context) {
  const commands = [];
  for (const source of getInstructionSources(context, { includeKinds: ['memory', 'scoped-rule', 'subagent', 'skill'] })) {
    const lines = source.lines || source.content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      COMMAND_SPAN.lastIndex = 0;
      let match;
      while ((match = COMMAND_SPAN.exec(lines[i])) !== null) {
        const text = match[1].trim();
        if (VALIDATION_COMMAND.test(text)) {
          commands.push({ source, lineNumber: i + 1, text });
        }
      }
    }
  }
  return commands;
}

function validateCommand(command, repoPath, packageScripts) {
  if (/(\|\|\s*true|;\s*true\s*$)/.test(command)) {
    return 'Validation command suppresses failures';
  }
  if (/\b--no-verify\b/.test(command)) {
    return 'Validation command bypasses hooks with --no-verify';
  }

  const npmRun = command.match(/\b(?:npm|pnpm|yarn)\s+run\s+([A-Za-z0-9:_-]+)/);
  if (npmRun && packageScripts && !packageScripts.has(npmRun[1])) {
    return `Referenced package script does not exist: ${npmRun[1]}`;
  }

  if (/\bnpm\s+test\b/.test(command) && packageScripts && !packageScripts.has('test')) {
    return 'Referenced package test script does not exist';
  }

  const nodeFile = command.match(/\bnode\b(?:\s+--[A-Za-z0-9-]+(?:\s+\S+)?)?\s+([^\s]+\.js)\b/);
  if (nodeFile && !pathOrGlobExists(repoPath, nodeFile[1])) {
    return `Referenced Node.js file does not exist: ${nodeFile[1]}`;
  }

  const pytestPath = command.match(/\bpytest\s+([^\s]+)/);
  if (pytestPath && !pytestPath[1].startsWith('-') && !pathOrGlobExists(repoPath, pytestPath[1])) {
    return `Referenced pytest path does not exist: ${pytestPath[1]}`;
  }

  const makeTarget = command.match(/\bmake\s+([A-Za-z0-9:_-]+)/);
  if (makeTarget && makeTarget[1] !== '-C' && !makeTargetExists(repoPath, makeTarget[1])) {
    return `Referenced Makefile target could not be found: ${makeTarget[1]}`;
  }

  return null;
}

function readPackageScripts(repoPath) {
  const pkgPath = path.join(repoPath, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return new Set(Object.keys(pkg.scripts || {}));
  } catch (err) {
    return null;
  }
}

function pathOrGlobExists(repoPath, value) {
  const clean = value.replace(/^['"]|['"]$/g, '');
  if (/[*?[\]{}]/.test(clean)) {
    const prefix = clean.split(/[*?[\]{}]/)[0].replace(/\/[^/]*$/, '');
    const dir = prefix || '.';
    return fs.existsSync(path.resolve(repoPath, dir));
  }
  return fs.existsSync(path.resolve(repoPath, clean));
}

function makeTargetExists(repoPath, target) {
  const candidates = ['Makefile', 'makefile'];
  for (const candidate of candidates) {
    const filePath = path.join(repoPath, candidate);
    if (!fs.existsSync(filePath)) continue;
    const content = fs.readFileSync(filePath, 'utf8');
    const regex = new RegExp(`^${escapeRegExp(target)}\\s*:`, 'm');
    return regex.test(content);
  }
  return false;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
