'use strict';

const { getPrimaryFileLabel, detail, fencedLineMask } = require('../rule-utils');

const COMMAND_PATTERNS = [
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

// "make" is the only tool word that doubles as an everyday English verb
// ("make sure", "make a branch"), so it gets its own handling: a bare or
// targeted `make` counts inside code context (a fenced block or inline
// backticks); in prose it needs a target token that is not a common
// English continuation.
const MAKE_PATTERN = /\bmake\b(?:\s+([A-Za-z_][\w./-]*))?/;
const MAKE_PROSE_CONTINUATIONS = new Set([
  'sure', 'certain', 'sense', 'a', 'an', 'the', 'it', 'this', 'that',
  'these', 'those', 'them', 'any', 'all', 'some', 'no', 'one', 'two',
  'your', 'our', 'my', 'his', 'her', 'its', 'their', 'change', 'changes',
  'use', 'note', 'notes', 'room', 'time', 'way', 'progress', 'mistakes',
  'and', 'or', 'of', 'to', 'do', 'not', 'is', 'are', 'was', 'were',
  'new', 'more', 'every', 'each', 'up',
]);

// True when the character at `index` sits inside an inline code span
// (an odd number of backticks precede it on the line).
function insideInlineCode(line, index) {
  let backticks = 0;
  for (let i = 0; i < index; i++) {
    if (line[i] === '`') backticks++;
  }
  return backticks % 2 === 1;
}

function matchMakeInvocation(line, inFence) {
  const match = line.match(MAKE_PATTERN);
  if (!match) return null;

  const inCode = inFence || insideInlineCode(line, match.index);
  const target = match[1];
  const plausibleTarget = target && !MAKE_PROSE_CONTINUATIONS.has(target.toLowerCase());

  if (inCode || plausibleTarget) return match[0];
  return null;
}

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
    const fenced = fencedLineMask(lines);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let command = null;

      for (const pattern of COMMAND_PATTERNS) {
        const match = line.match(pattern);
        if (match) {
          command = match[0];
          break;
        }
      }

      if (!command) {
        command = matchMakeInvocation(line, fenced[i]);
      }

      if (command) {
        found.push({ lineNumber: i + 1, command, line: line.trim() });
      }
    }

    if (found.length === 0) {
      // A machine-scope contract file is not a project: it has no build to
      // validate, so the requirement is waived rather than failed.
      if (context.scope === 'machine') {
        return {
          passed: true,
          score: 15,
          message: 'No validation commands required for machine-scope instruction files',
          details: ['Requirement waived: machine-scope files document machine policy, not a buildable project'],
        };
      }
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
      (f) => detail(context.claudeMd, f.lineNumber, `Found command "${f.command}"`, f.line)
    );

    return {
      passed: true,
      score: 15,
      message: `Found ${found.length} validation command(s)`,
      details,
    };
  },
};
