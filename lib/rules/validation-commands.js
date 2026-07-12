'use strict';

const { getPrimaryFileLabel } = require('../rule-utils');

const COMMAND_PATTERNS = [
  /\b(make)\b/,
  /\b(npm)\s+(run|test|exec)\b/,
  /\b(npx)\s+\S+/,
  /\b(pnpm)\s+(run|test|exec)\b/,
  /\b(yarn)\s+(run|test)\b/,
  /\b(cargo)\s+(build|test|check|clippy|fmt)\b/,
  /\b(pytest)\b/,
  /\b(python)\s+-m\s+(pytest|unittest)\b/,
  /\b(jest)\b/,
  /\b(vitest)\b/,
  /\b(eslint)\b/,
  /\b(prettier)\b/,
  /\b(tsc)\b/,
  /\b(go)\s+(test|build|vet|fmt)\b/,
  /\b(rustfmt)\b/,
  /\b(black)\b/,
  /\b(ruff)\b/,
  /\b(flake8)\b/,
  /\b(mypy)\b/,
  /\b(just)\s+\S+/,
  /\b(gradle)\s+\S+/,
  /\b(mvn)\s+\S+/,
  /\b(bazel)\s+(build|test)\b/,
  /\b(node)\s+\S+\.js\b/,
];

module.exports = {
  name: 'validation-commands',
  description: 'Primary instruction file MUST contain at least one explicit build, test, lint, or format command',
  severity: 'error',
  maxPoints: 15,

  check(context) {
    const fileLabel = getPrimaryFileLabel(context);
    if (!context.claudeMd) {
      return {
        passed: false,
        score: 0,
        message: 'No agent instruction file found',
        details: ['No supported agent instruction file exists to check for validation commands'],
      };
    }

    const found = [];
    const lines = context.claudeMd.lines;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const pattern of COMMAND_PATTERNS) {
        const match = line.match(pattern);
        if (match) {
          found.push({ lineNumber: i + 1, command: match[0], line: line.trim() });
          break;
        }
      }
    }

    if (found.length === 0) {
      return {
        passed: false,
        score: 0,
        message: `No validation commands found in ${fileLabel}`,
        details: [
          `${fileLabel} must contain at least one build, test, lint, or format command`,
          'Examples: npm test, cargo build, pytest, make lint',
        ],
      };
    }

    const details = found.map(
      (f) => `Found command "${f.command}" [line ${f.lineNumber}]: ${f.line}`
    );

    return {
      passed: true,
      score: 15,
      message: `Found ${found.length} validation command(s)`,
      details,
    };
  },
};
