'use strict';

const EXPLANATIONS = {
  'context-budget': {
    rationale: 'Every token of CLAUDE.md is injected into the agent\'s context window on every request. Files over 150 lines waste context that could hold actual code, causing the agent to miss important details or hit token limits.',
    good: [
      '# CLAUDE.md',
      '## Commands',
      '- MUST run `npm test`',
      '## Standards',
      '- MUST NOT use var; instead, use const',
    ],
    bad: [
      '# My Project — A Very Long CLAUDE.md',
      '## Getting Started (belongs in README)',
      '## Full API Reference (belongs in docs/)',
      '## Deployment Runbook (belongs in a skill)',
      '... 200+ lines of content ...',
    ],
    scoring: 'Full score (10) for <=150 lines. Half score (5) for 151-200. Zero for >200. -3 per rule file >80 lines.',
    autofix: false,
  },

  'validation-commands': {
    rationale: 'Without explicit build/test/lint commands, the agent guesses how to validate changes — often incorrectly. A single `npm test` line prevents entire classes of broken commits.',
    good: [
      '- You MUST run `npm test` before committing',
      '- You MUST run `cargo clippy` to check for warnings',
    ],
    bad: [
      '- Make sure to test your code (no specific command)',
      '- Run the tests (which tests? how?)',
    ],
    scoring: 'Full score (15) if at least one recognized command found. Zero otherwise. Recognizes npm, cargo, pytest, go, make, and 20+ more tools.',
    autofix: false,
  },

  'tier-separation': {
    rationale: 'CLAUDE.md is for agent behavior instructions. Project descriptions, quickstart guides, and deployment runbooks belong in README.md or playbooks. Mixing tiers confuses the agent about what\'s an instruction vs background info.',
    good: [
      '## Commands',
      '- MUST run tests',
      '## Security',
      '- MUST NOT commit .env files',
    ],
    bad: [
      '## Getting Started (README material)',
      '## Installation Guide (README material)',
      '## Step 1: Deploy to Staging (runbook material)',
    ],
    scoring: 'Full score (10) with no tier violations. -2 per misplaced section detected.',
    autofix: false,
  },

  'instruction-signaling': {
    rationale: 'RFC 2119 keywords (MUST, SHOULD, MAY) tell the agent whether a rule is mandatory, recommended, or optional. Without them, the agent can\'t prioritize conflicting instructions.',
    good: [
      '- You MUST use strict mode in all files',
      '- You SHOULD prefer const over let',
      '- You MAY use console.log for debugging',
    ],
    bad: [
      '- Use strict mode (mandatory or optional?)',
      '- Prefer const (how strongly?)',
    ],
    scoring: 'Score = (signaled / total instructions) * 10. Passes at >=50% signaling.',
    autofix: true,
  },

  'duplication-detection': {
    rationale: 'Duplicate content between CLAUDE.md and README.md wastes context tokens and creates drift risk — when one copy is updated but the other isn\'t, the agent gets contradictory instructions.',
    good: ['CLAUDE.md: agent instructions only', 'README.md: project description and setup'],
    bad: ['Same command list in both files', 'Same architecture description copy-pasted'],
    scoring: 'Full score (10) with no duplicates. -2 per duplicated line or code block.',
    autofix: false,
  },

  'one-instruction-per-bullet': {
    rationale: 'Multi-instruction bullets are easy to partially follow. Splitting them ensures each instruction is individually trackable and reduces the chance of the agent missing one.',
    good: ['- MUST run tests before committing', '- MUST run the linter after changes'],
    bad: ['- Run tests before committing. Also run the linter. And format the code.'],
    scoring: 'Full score (10) with no multi-instruction bullets. -2 per violation.',
    autofix: true,
  },

  'positive-negative-examples': {
    rationale: 'Telling the agent "don\'t do X" without saying what to do instead leaves it guessing. Adding "instead, do Y" gives a clear alternative path.',
    good: ['- MUST NOT use var; instead, use const or let'],
    bad: ['- NEVER use eval (ok but what should I use instead?)'],
    scoring: 'Score = (1 - negativeOnly/totalNegative) * 10. Checks nearby lines for "instead" guidance.',
    autofix: true,
  },

  'directory-structure': {
    rationale: 'Vague filenames like rule1.md or misc.md are impossible to navigate. Descriptive names let both agents and humans find relevant rules by scanning the directory.',
    good: ['.claude/rules/authentication.md', '.claude/rules/code-style.md'],
    bad: ['.claude/rules/rule1.md', '.claude/rules/misc.md', '.claude/rules/stuff.md'],
    scoring: 'Full score (10) if all names are descriptive. -3 per vague filename. Also checks frontmatter paths/globs.',
    autofix: false,
  },

  'staleness-signals': {
    rationale: 'TODO, FIXME, and placeholder text in CLAUDE.md signals that the instructions are incomplete. Agents may follow incomplete instructions or get confused by placeholder content.',
    good: ['- MUST run `npm test` before committing'],
    bad: ['- TODO: add test command', '- FIXME: update this section', '- TBD'],
    scoring: 'Full score (5) with no markers. -1 per staleness marker found.',
    autofix: true,
  },

  'security-invariants': {
    rationale: 'Without security rules, agents may commit secrets, log sensitive data, or write insecure code. Even a few lines about credential handling dramatically reduce security incidents.',
    good: [
      '- API keys MUST NEVER appear in source code',
      '- MUST NOT commit .env files; instead, use .env.example',
    ],
    bad: ['(no mention of secrets, credentials, or sensitive data at all)'],
    scoring: 'Score = min(10, uniqueSecurityTopics * 3). Covers secrets, .env, API keys, tokens, auth, passwords, etc.',
    autofix: false,
  },

  'link-path-validation': {
    rationale: 'File paths in CLAUDE.md that don\'t match the actual repo structure cause the agent to reference non-existent files, leading to errors and confusion.',
    good: ['- Source code lives in `lib/` (and lib/ exists)'],
    bad: ['- Source code lives in `src/core/` (but src/core/ does not exist)'],
    scoring: 'Full score (5) if all referenced paths exist. -1 per broken reference.',
    autofix: false,
  },

  'section-ordering': {
    rationale: 'A consistent section order across repos means agents can predictably locate information. Commands first (most critical), then architecture, standards, security.',
    good: ['## Commands', '## Architecture', '## Code Standards', '## Security'],
    bad: ['## Security', '## Commands (should come first)', '## Architecture'],
    scoring: 'Full score (5) if sections follow canonical order. -2 per out-of-order section.',
    autofix: false,
  },

  'readability': {
    rationale: 'Extremely long bullets, deeply nested lists, and walls of text degrade both agent and human comprehension. Breaking content into smaller, well-structured chunks improves instruction following.',
    good: ['- Short, clear instruction (under 200 chars)', '  - One level of nesting only'],
    bad: ['- A very very long bullet that goes on for 300+ characters with multiple clauses and sub-instructions all crammed together...'],
    scoring: 'Full score (5) if no readability issues. -1 per long bullet, deep nesting, or text wall.',
    autofix: false,
  },

  'cross-file-consistency': {
    rationale: 'Rule files in .claude/rules/ with frontmatter globs that point to non-existent directories are dead rules that will never activate, silently leaving parts of your codebase ungoverned.',
    good: ['---\\nglobs: src/auth/**\\n--- (and src/auth/ exists)'],
    bad: ['---\\nglobs: src/legacy/**\\n--- (but src/legacy/ was deleted)'],
    scoring: 'Full score (5) if all globs reference existing paths. -2 per stale glob.',
    autofix: false,
  },
};

/**
 * Formats a detailed explanation of a rule for terminal output.
 */
function formatExplanation(ruleName) {
  const info = EXPLANATIONS[ruleName];
  if (!info) {
    return `\x1b[31mUnknown rule: "${ruleName}"\x1b[0m\n\nAvailable rules:\n${Object.keys(EXPLANATIONS).map((r) => `  - ${r}`).join('\n')}`;
  }

  const c = { reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m', green: '\x1b[32m', red: '\x1b[31m', cyan: '\x1b[36m', yellow: '\x1b[33m' };
  const lines = [];

  lines.push('');
  lines.push(`${c.bold}${c.cyan}${ruleName}${c.reset}`);
  lines.push(`${'─'.repeat(56)}`);
  lines.push('');
  lines.push(`${c.bold}Why this matters:${c.reset}`);
  lines.push(`  ${info.rationale}`);
  lines.push('');
  lines.push(`${c.green}${c.bold}Good examples:${c.reset}`);
  for (const ex of info.good) {
    lines.push(`  ${c.green}✓${c.reset} ${ex}`);
  }
  lines.push('');
  lines.push(`${c.red}${c.bold}Bad examples:${c.reset}`);
  for (const ex of info.bad) {
    lines.push(`  ${c.red}✗${c.reset} ${ex}`);
  }
  lines.push('');
  lines.push(`${c.bold}Scoring:${c.reset}`);
  lines.push(`  ${info.scoring}`);
  lines.push('');
  lines.push(`${c.bold}Auto-fixable:${c.reset} ${info.autofix ? `${c.green}Yes${c.reset} (use --fix)` : `${c.yellow}No${c.reset}`}`);
  lines.push('');

  return lines.join('\n');
}

/**
 * Lists all available rules with brief descriptions.
 */
function listRules() {
  const lines = [];
  lines.push('');
  lines.push('\x1b[1mAvailable rules:\x1b[0m');
  lines.push(`${'─'.repeat(56)}`);
  for (const [name, info] of Object.entries(EXPLANATIONS)) {
    const fix = info.autofix ? ' \x1b[32m[fixable]\x1b[0m' : '';
    lines.push(`  \x1b[36m${name}\x1b[0m${fix}`);
    lines.push(`    ${info.rationale.substring(0, 80)}...`);
  }
  lines.push('');
  return lines.join('\n');
}

module.exports = { formatExplanation, listRules, EXPLANATIONS };
