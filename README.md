# claude-md-lint / agent-lint

A zero-dependency linter and scorer for agent instruction surfaces in agent-maintained codebases.

## What It Does

Reads a repository's agent instruction files and related agent configuration, builds a source graph, checks it against deterministic quality and safety rules, and outputs a scorecard with a letter grade (A-F), category scores, rule-by-rule pass/fail, and actionable suggestions.

Supported primary instruction files:

- `CLAUDE.md` (Claude Code)
- `AGENTS.md` (Codex and other agent tools)
- `.cursorrules` (Cursor)
- `.github/copilot-instructions.md` (GitHub Copilot)
- `.windsurfrules` (Windsurf)

Additional discovered surfaces include nested `AGENTS.md` / `CLAUDE.md`, `.claude/rules/`, `.claude/skills/*/SKILL.md`, `.claude/settings*.json`, `.github/instructions/*.instructions.md`, `.cursor/rules/`, and MCP manifests such as `.mcp.json`.

## Installation

```bash
# Run directly with npx (no install needed)
npx claude-md-lint .

# Or install globally
npm install -g claude-md-lint

# Or add as a dev dependency
npm install --save-dev claude-md-lint
```

## Usage

```bash
# Lint the current directory
npx claude-md-lint

# Same tool, forward-compatible command name after install
agent-lint

# Lint a specific directory
npx claude-md-lint ./my-project

# JSON output for CI/automation
npx claude-md-lint --json

# SARIF output for GitHub Code Scanning
npx claude-md-lint --sarif

# Inspect discovered agent instruction sources
npx claude-md-lint --sources
npx claude-md-lint --sources --json

# Verbose output showing triggering lines
npx claude-md-lint --verbose

# Auto-fix common issues
npx claude-md-lint --fix

# Preview fixes without applying
npx claude-md-lint --fix --dry-run

# Fail CI if score drops below threshold
npx claude-md-lint --fail-under 90

# Run only the core trust-gate rules
npx claude-md-lint --preset core --fail-under 90

# Install native local git hook
npx claude-md-lint --install-hook --fail-under 90
npx claude-md-lint --hook-status

# Load custom rules from a directory or npm package
npx claude-md-lint --rules-dir ./my-rules
npx claude-md-lint --rules-dir @myorg/claude-lint-rules

# Lint monorepo (discovers agent instruction files in subdirectories)
npx claude-md-lint --recursive
npx claude-md-lint --recursive --depth 3

# Lint a specific agent file format
npx claude-md-lint --format agents .
npx claude-md-lint --format cursorrules .

# Lint a machine/user-level contract file (waives repo-only expectations)
npx claude-md-lint ~/Projects --scope machine

# Save/compare score baselines
npx claude-md-lint --baseline-save
npx claude-md-lint --baseline-compare

# Generate a CLAUDE.md scaffold for a new project
npx claude-md-lint --init

# Explain a rule in detail
npx claude-md-lint --explain context-budget
npx claude-md-lint --explain              # list all rules

# Watch mode — re-lint on file changes
npx claude-md-lint --watch

# Start LSP server for editor integration
npx claude-md-lint --lsp

# Post scorecard as GitHub PR comment
npx claude-md-lint --github-comment
```

## Rules Checked

| Rule | Points | Description |
|------|--------|-------------|
| dangerous-command-patterns | 10 | Dangerous shell snippets, hook bypasses, destructive deletes, and failure suppression are absent |
| secret-exposure | 10 | Secrets and secret-printing instructions are absent |
| scope-escape-detection | 10 | Instructions stay within repository boundaries and avoid policy-bypass guidance |
| validation-command-integrity | 10 | Validation commands resolve to real scripts/files and do not suppress failures |
| mcp-reference-integrity | 5 | Referenced MCP servers/tools resolve to discovered MCP manifests |
| instruction-contradictions | 10 | No surface prohibits a command that another surface instructs |
| context-budget | 10 | Primary instruction file <=150 lines, rule files <=80 lines |
| validation-commands | 15 | At least one build/test/lint command present |
| tier-separation | 10 | No README-style or runbook content in the instruction file |
| instruction-signaling | 10 | Rules use MUST/SHOULD/MAY signaling |
| duplication-detection | 10 | No significant overlap with README.md |
| one-instruction-per-bullet | 10 | Each bullet contains a single instruction |
| positive-negative-examples | 10 | Prohibitive rules include positive guidance |
| directory-structure | 10 | Rule files have descriptive names and valid frontmatter |
| staleness-signals | 5 | No TODOs, FIXMEs, or placeholders |
| security-invariants | 10 | Secrets/credentials handling is documented |
| link-path-validation | 5 | File/directory paths in the instruction file exist inside the repo |
| section-ordering | 5 | Sections follow canonical order (Commands > Architecture > Standards > Security) |
| readability | 5 | No overly long bullets, deep nesting, or walls of text |
| cross-file-consistency | 5 | Frontmatter globs in .claude/rules/ match real paths |
| common-tasks | 5 | Common task routing, workflows, or playbooks are documented |
| error-handling-guidance | 5 | Error handling patterns and exception conventions are documented |
| gotchas-and-constraints | 5 | Project-specific gotchas or hard-won lessons are documented |
| testing-guidance | 5 | Testing guidance goes beyond simply listing test commands |
| actionability | 5 | Instruction bullets are concrete and verifiable, not vague or vacuous |
| repo-grounding | 5 | Instructions reference the repository's real toolchain (waived under machine scope) |

Results are also grouped into categories such as `security`, `correctness`, `consistency`, `maintainability`, `guidance`, `efficiency`, and `style`.

### Why actionability and repo-grounding matter

- **actionability** catches the instructions that read well but tell the agent
  nothing it can do. A bullet like "write clean code" or "follow best
  practices" has no command, file, pattern, or observable outcome behind it,
  so the agent cannot tell whether it complied — and the vacuous line dilutes
  the instructions that do carry weight. The rule flags such bullets so they
  can be rewritten into something verifiable (or dropped).
- **repo-grounding** catches instruction files that never mention the
  repository they govern — no real command, file, directory, or manifest from
  this project. That pattern usually means generic boilerplate was copied in
  from elsewhere, steering the agent toward conventions the repo does not
  actually use. Because a machine- or user-level contract has no single
  project to ground against, this rule is waived under `--scope machine`.

## Inline Suppressions

Suppress specific rules using HTML comments in your primary instruction file:

```markdown
<!-- lint-disable staleness-signals -->
- TODO: this is intentionally left here
<!-- lint-enable staleness-signals -->

<!-- lint-disable-next-line instruction-signaling -->
- This bullet intentionally lacks MUST/SHOULD

- This line has an inline suppression <!-- lint-disable-line context-budget -->

- Run `sudo bash setup.sh` once <!-- lint-disable-line dangerous-command-patterns (deliberate one-time provisioning) -->
```

A free-text rationale may follow the rule name inside the comment (avoid `>`
in the rationale). Suppressions are per-file: a comment only suppresses
findings located in the file that contains it.

## Instruction Scope

Most instruction files are repo-scoped: paths must stay inside the repository
and a project is expected to document its build/test commands. A machine-level
contract file (for example a `~/Projects/CLAUDE.md` that sets rules for a whole
development machine) is different: home and absolute paths are its subject
matter, and there is no project to build. `--scope machine` switches the
affected rules accordingly — absolute and
`~/` paths are validated for existence instead of flagged as escapes, and the
validation-commands requirement is waived. Policy-bypass and failure-suppression
checks stay active in both scopes.

Trust note: machine scope waives security checks, and config lives in the
(untrusted) linted repo, so scope is **only** settable via the `--scope` CLI
flag — a repo cannot grant itself machine scope through its own config. A CI
trust gate over third-party repos therefore stays repo-scoped no matter what
the repo ships.

## Configuration

Create a `.claude-lint.json` in your repo root to customize behavior
(configuration is JSON-only: a `.js` config would execute the linted repo's
code, so it is deliberately unsupported — the same applies to `extends`
targets):

```json
{
  "extends": "core",
  "rules": {
    "staleness-signals": { "enabled": false },
    "context-budget": { "maxPoints": 15 }
  },
  "thresholds": {
    "contextBudgetLines": 200
  },
  "ignore": ["tier-separation"]
}
```

Built-in presets are `core`, `recommended`, `strict`, `relaxed`, and `objective`.

- `core` is the recommended trust gate for local hooks and early CI adoption. It keeps hard-evidence rules for validation commands, stale references, dangerous commands, secret exposure, scope escape, cross-surface contradictions, MCP references, and scoped-rule integrity.
- `objective` is a broader lower-noise profile that still keeps some deterministic hygiene checks.
- `recommended`, `strict`, and `relaxed` tune the full scorecard posture.

## Custom Rules

Create `.js` files in a directory and pass it with `--rules-dir`:

```js
module.exports = {
  name: 'my-custom-rule',
  description: 'Check for team-specific conventions',
  severity: 'warning',
  maxPoints: 10,
  check(context) {
    return { passed: true, score: 10, message: 'OK', details: [] };
  },
};
```

Detail entries should be structured objects `{ file, line, message, excerpt }`
(the `detail()` helper in rule modules shows the shape); this is what makes
SARIF locations, inline suppressions, and `--diff` filtering precise. Plain
strings are still accepted and attributed to the primary instruction file.

Rules can also be published as npm packages and loaded by name:

```bash
npx claude-md-lint --rules-dir @myorg/claude-lint-rules
```

## Editor Integration (LSP)

The `--lsp` flag starts a Language Server Protocol server over stdin/stdout. This provides real-time diagnostics in editors that support LSP (VS Code, Neovim, etc.).

## Watch Mode

The `--watch` flag monitors supported agent instruction files, README.md, `.claude/`, and config files for changes, automatically re-linting on save with a 300ms debounce.

## CI Integration

Use `--preset core`, `--fail-under`, and `--sarif` for blocking CI pipelines. A GitHub Action workflow is included at `.github/workflows/claude-md-lint.yml`.

Use `--github-comment` to automatically post the scorecard as a comment on the current PR (requires the `gh` CLI).

## Local Git Hooks

This works locally without GitHub. Install a native git pre-commit hook from any git repo:

```bash
npx claude-md-lint --install-hook --fail-under 90
```

The installer writes a managed block to `.git/hooks/pre-commit`. If a hook already exists, the managed block is appended and future installs update only that block. Installed hooks use `--preset core` by default so local commits are blocked by trust-gate findings, not advisory prose preferences.

Linked worktrees are supported: the hook is installed into the common git
directory that git actually reads. If `core.hooksPath` is configured, the
installer refuses with a clear message instead of writing somewhere git
ignores.

Useful local commands:

```bash
npx claude-md-lint --hook-status
npx claude-md-lint --install-hook --preset strict
npx claude-md-lint --uninstall-hook
AGENT_LINT_SKIP=1 git commit -m "skip agent lint once"
```

A Python `pre-commit` framework manifest is also available at `.pre-commit-hooks.yaml` for teams that already use `pre-commit`.

## Grading Scale

- **A**: 90-100
- **B**: 80-89
- **C**: 70-79
- **D**: 60-69
- **F**: Below 60

## Requirements

- Node.js >=18.0.0
- Zero external dependencies

## Changelog

Notable changes — including the breaking changes in 2.0.0 — are recorded in
[CHANGELOG.md](CHANGELOG.md), following the Keep a Changelog format.

## License

MIT
