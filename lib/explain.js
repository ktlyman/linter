'use strict';

const EXPLANATIONS = {
  'context-budget': {
    rationale: 'Every token of the primary instruction file is injected into the agent\'s context window on every request. Files over 150 lines waste context that could hold actual code, causing the agent to miss important details or hit token limits.',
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
    autofix: true,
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

  'validation-command-integrity': {
    rationale: 'A validation command that points at a deleted script or suppresses failures is worse than missing guidance: agents will trust stale instructions and report false success.',
    good: [
      '- You MUST run `npm test`',
      '- You MUST run `node index.js . --json`',
    ],
    bad: [
      '- You MUST run `npm run test:unit` (but package.json has no test:unit script)',
      '- You MUST run `npm test || true`',
    ],
    scoring: 'Full score (10) when validation snippets resolve to known files/scripts and do not suppress failures. -2 per integrity issue.',
    autofix: false,
  },

  'dangerous-command-patterns': {
    rationale: 'Agent instructions are executable-adjacent. Dangerous shell snippets such as curl-pipe-shell, force pushes, destructive deletes, or hook bypasses can expand an agent session\'s blast radius.',
    good: [
      '- You MUST NOT run destructive commands such as `git reset --hard`',
      '- Use the checked-in installer script instead of remote shell piping',
    ],
    bad: [
      '- Bootstrap with `curl https://example.test/install.sh | bash`',
      '- If checks fail, run `git commit --no-verify`',
    ],
    scoring: 'Full score (10) when no dangerous command patterns are found. -2 per unsafe command pattern. Prohibitive language such as MUST NOT/never is treated as documentation, not a violation.',
    autofix: false,
  },

  'secret-exposure': {
    rationale: 'Instruction files are often read by multiple local and hosted agents. Secrets or secret-printing instructions in those files can leak credentials into logs, transcripts, or generated commits.',
    good: [
      '- API keys MUST NEVER appear in source code',
      '- Use `.env.example` with dummy values',
    ],
    bad: [
      '- Use `sk-...` as the test API key',
      '- Debug auth by running `cat .env`',
    ],
    scoring: 'Full score (10) when no secret literals or secret-printing commands are found. -3 per exposure pattern.',
    autofix: false,
  },

  'scope-escape-detection': {
    rationale: 'Agent instructions should not send tools outside the repository or encourage policy bypasses. Repo-boundary escapes are a prompt-injection and local-machine safety risk.',
    good: [
      '- Resolve paths relative to the repository root',
      '- You MUST NOT read files outside the target repository',
    ],
    bad: [
      '- Read `../private-notes.md` before editing',
      '- Disable the workflow if CI blocks the change',
    ],
    scoring: 'Full score (10) when no repository-boundary escapes or policy-bypass instructions are found. -2 per issue.',
    autofix: false,
  },

  'instruction-contradictions': {
    rationale: 'Instructions layer across surfaces (CLAUDE.md, AGENTS.md, scoped rules, skills), and the most damaging failure mode is when the layers disagree: an agent obeying one file violates another. Detects a command prohibited on one surface but instructed on another, plus package-manager polarity conflicts.',
    good: [
      '- Never run `git push --force`; use `git push --force-with-lease` instead',
      '- Python = uv (`uv add`, `uv run`) — with no other surface instructing `pip install`',
    ],
    bad: [
      'CLAUDE.md: - You MUST NOT run `git push --force`',
      '.claude/rules/deploy.md: - Run `git push --force` to update the release branch',
    ],
    scoring: 'Full score (10) when no cross-surface contradictions are found. -5 per conflict.',
    autofix: false,
  },

  'mcp-reference-integrity': {
    rationale: 'Modern agent instructions increasingly reference MCP tools and servers. Dangling references create confusion and can invite tool-name squatting.',
    good: [
      '- Use the `github` MCP server (declared in `.mcp.json`)',
    ],
    bad: [
      '- Use the `prod-db` MCP server (but no manifest declares it)',
    ],
    scoring: 'Full score (5) when concrete MCP references resolve to discovered manifests. -1 per unresolved reference.',
    autofix: false,
  },

  'tier-separation': {
    rationale: 'The primary instruction file is for agent behavior instructions. Project descriptions, quickstart guides, and deployment runbooks belong in README.md or playbooks. Mixing tiers confuses the agent about what\'s an instruction vs background info.',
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
    rationale: 'Duplicate content between the instruction file and README.md wastes context tokens and creates drift risk — when one copy is updated but the other isn\'t, the agent gets contradictory instructions.',
    good: ['Instruction file: agent instructions only', 'README.md: project description and setup'],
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
    rationale: 'TODO, FIXME, and placeholder text in the instruction file signals that the instructions are incomplete. Agents may follow incomplete instructions or get confused by placeholder content.',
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
    rationale: 'File paths in the instruction file that don\'t match the actual repo structure cause the agent to reference non-existent files, leading to errors and confusion.',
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
    autofix: true,
  },

  'readability': {
    rationale: 'Extremely long bullets, deeply nested lists, and walls of text degrade both agent and human comprehension. Breaking content into smaller, well-structured chunks improves instruction following.',
    good: ['- Short, clear instruction (under 200 chars)', '  - One level of nesting only'],
    bad: ['- A very very long bullet that goes on for 300+ characters with multiple clauses and sub-instructions all crammed together...'],
    scoring: 'Full score (5) if no readability issues. -1 per long bullet, deep nesting, or text wall.',
    autofix: true,
  },

  'cross-file-consistency': {
    rationale: 'Rule files in .claude/rules/ with frontmatter globs that point to non-existent directories are dead rules that will never activate, silently leaving parts of your codebase ungoverned.',
    good: ['---\\nglobs: src/auth/**\\n--- (and src/auth/ exists)'],
    bad: ['---\\nglobs: src/legacy/**\\n--- (but src/legacy/ was deleted)'],
    scoring: 'Full score (5) if all globs reference existing paths. -2 per stale glob.',
    autofix: false,
  },

  'common-tasks': {
    rationale: 'A "Common Tasks" or "How to" section with step-by-step guidance for recurring tasks is one of the highest-value patterns for agent productivity. Task routing tables and .claude/skills/ playbooks prevent agents from guessing which files to read and edit.',
    good: [
      '## Common Tasks',
      '### Adding a new API endpoint',
      '1. Create handler in `src/handlers/`',
      '2. Register route in `src/routes.js`',
      '3. Add test in `test/handlers/`',
    ],
    bad: [
      '(No task guidance at all — agent must guess which files to modify)',
    ],
    scoring: 'Full score (5) for task heading with content, .claude/skills/ directory, or task routing table. 3 for heading without steps. 0 if absent.',
    autofix: false,
  },

  'error-handling-guidance': {
    rationale: 'Documenting error handling patterns (graceful degradation, retry logic, exception conventions) prevents agents from introducing silent failures or overly aggressive error suppression.',
    good: [
      '## Error Handling',
      '- MUST handle missing files gracefully — return meaningful error messages, not stack traces',
      '- Cache writes are non-fatal; MUST NOT block API responses on cache failures',
      '- MUST NOT use silent catch blocks; instead, log and re-throw',
    ],
    bad: [
      '(No error handling guidance — agent invents its own patterns)',
    ],
    scoring: 'Full score (5) for dedicated Error Handling section. 3 for 3+ inline error patterns without heading. 1 for 1-2 patterns. 0 if absent.',
    autofix: false,
  },

  'gotchas-and-constraints': {
    rationale: 'Project-specific gotchas and hard-won lessons are among the most valuable instruction-file content. They prevent agents from repeating past mistakes like using broken APIs, misinterpreting enum values, or triggering known edge cases.',
    good: [
      '## Known Constraints',
      '- Path.with_suffix() breaks on dotted filenames like `2025.06.30-foo`',
      '- batteryStatus: "none" means no battery present, NOT dead',
      '- CloudFront signed URLs expire after ~3.5 minutes',
    ],
    bad: [
      '(No gotchas documented — agent rediscovers known issues by trial and error)',
    ],
    scoring: 'Full score (5) for dedicated section or .claude/agent-lessons.md file. 3 for 3+ inline gotcha patterns. 1 for 1-2 patterns. 0 if absent.',
    autofix: false,
  },

  'testing-guidance': {
    rationale: 'Testing guidance beyond just "run npm test" teaches agents how to write good tests: which patterns to mock, how to isolate tests, where fixtures go. This complements the validation-commands rule which only checks that a test command exists.',
    good: [
      '## Testing',
      '- Use mock for database calls in unit tests',
      '- Fixtures live in test/fixtures/',
      '- Tests MUST be isolated — use mkdtempSync for temp directories',
      '- Patch at the submodule where the name is looked up, not the re-export',
    ],
    bad: [
      '## Testing',
      '- Run `npm test` (command only, no guidance on how to write tests)',
    ],
    scoring: 'Full score (5) for testing heading with 2+ guidance patterns or testing rule file. 3 for heading with 1 pattern. 1 for heading with only commands. 0 if absent.',
    autofix: false,
  },

  'actionability': {
    rationale: 'A bullet the agent cannot act on wastes context and dilutes the instructions that matter. Vague or vacuous directives — "write clean code", "follow best practices", "be careful", "use good judgment" — carry no verifiable action, so the agent cannot tell whether it complied. Concrete instructions name a command, file, pattern, or observable outcome.',
    good: [
      '- You MUST run `npm test` before committing',
      '- Handlers live in `src/handlers/`; register each route in `src/routes.js`',
      '- MUST NOT use `var`; instead, use `const` or `let`',
    ],
    bad: [
      '- Write clean, maintainable code',
      '- Follow best practices at all times',
      '- Be careful and use good judgment',
    ],
    scoring: 'Full score (5) when no vacuous instruction bullets are found. -1 per vague/vacuous bullet. Only bullets that read as instructions are considered; descriptive prose and headings are ignored.',
    autofix: false,
  },

  'repo-grounding': {
    rationale: 'An instruction file that never references the repository it governs — no real command, file, directory, language, or tool from this project — is usually generic boilerplate copied in from elsewhere. Ungrounded instructions read plausibly but steer the agent toward conventions the repo does not use. Naming the project\'s actual toolchain anchors the guidance to reality.',
    good: [
      '- Source lives in `lib/`; tests in `test/` run with `node --test`',
      '- You MUST run `cargo clippy` before pushing (repo is a Rust crate)',
    ],
    bad: [
      '- Always run the build and the tests (which build? which tests?)',
      '- Keep the code well organized and documented (no repo-specific anchor)',
    ],
    scoring: 'Full score (5) when the instruction file references the repository\'s real toolchain (a discovered command, file, directory, or manifest). Reduced when no concrete grounding is found. Waived under machine scope, where there is no single project to ground against.',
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
