# claude-md-lint

A linter and scorer for CLAUDE.md documentation architecture in agent-maintained codebases.

## What It Does

Reads a repository's CLAUDE.md file(s) and `.claude/` directory structure, checks them against best-practice rules, and outputs a scorecard with a letter grade (A-F), rule-by-rule pass/fail, and actionable suggestions.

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

# Lint a specific directory
npx claude-md-lint ./my-project

# JSON output for CI/automation
npx claude-md-lint --json

# SARIF output for GitHub Code Scanning
npx claude-md-lint --sarif

# Verbose output showing triggering lines
npx claude-md-lint --verbose

# Auto-fix common issues
npx claude-md-lint --fix

# Preview fixes without applying
npx claude-md-lint --fix --dry-run

# Fail CI if score drops below threshold
npx claude-md-lint --fail-under 90

# Load custom rules from a directory or npm package
npx claude-md-lint --rules-dir ./my-rules
npx claude-md-lint --rules-dir @myorg/claude-lint-rules

# Lint monorepo (discovers CLAUDE.md in subdirectories)
npx claude-md-lint --recursive
npx claude-md-lint --recursive --depth 3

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

# Diff-aware linting — only report issues on changed lines
npx claude-md-lint --diff main
npx claude-md-lint --diff HEAD~1

# Lint alternative agent config formats
npx claude-md-lint --format cursorrules .
npx claude-md-lint --format copilot .
npx claude-md-lint --format windsurf .

# Markdown output for PRs/wikis
npx claude-md-lint --markdown

# Score trend tracking
npx claude-md-lint --history-save
npx claude-md-lint --history-show

# Generate CI templates
npx claude-md-lint --ci github
npx claude-md-lint --ci gitlab
npx claude-md-lint --init --ci bitbucket

# Post scorecard as GitHub PR comment
npx claude-md-lint --github-comment
```

## Rules Checked

| Rule | Points | Description |
|------|--------|-------------|
| context-budget | 10 | Root CLAUDE.md <=150 lines, rule files <=80 lines |
| validation-commands | 15 | At least one build/test/lint command present |
| tier-separation | 10 | No README-style or runbook content in CLAUDE.md |
| instruction-signaling | 10 | Rules use MUST/SHOULD/MAY signaling |
| duplication-detection | 10 | No significant overlap with README.md |
| one-instruction-per-bullet | 10 | Each bullet contains a single instruction |
| positive-negative-examples | 10 | Prohibitive rules include positive guidance |
| directory-structure | 10 | Rule files have descriptive names and valid frontmatter |
| staleness-signals | 5 | No TODOs, FIXMEs, or placeholders |
| security-invariants | 10 | Secrets/credentials handling is documented |
| link-path-validation | 5 | File/directory paths in CLAUDE.md actually exist |
| section-ordering | 5 | Sections follow canonical order (Commands > Architecture > Standards > Security) |
| readability | 5 | No overly long bullets, deep nesting, or walls of text |
| cross-file-consistency | 5 | Frontmatter globs in .claude/rules/ match real paths |

## Inline Suppressions

Suppress specific rules using HTML comments in your CLAUDE.md:

```markdown
<!-- lint-disable staleness-signals -->
- TODO: this is intentionally left here
<!-- lint-enable staleness-signals -->

<!-- lint-disable-next-line instruction-signaling -->
- This bullet intentionally lacks MUST/SHOULD

- This line has an inline suppression <!-- lint-disable-line context-budget -->
```

## Configuration

Create a `.claude-lint.json` in your repo root to customize behavior:

```json
{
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

### Shareable Presets

Use the `extends` field to inherit from built-in presets or shared config files:

```json
{
  "extends": "strict",
  "rules": { "readability": { "enabled": false } }
}
```

Built-in presets: `strict`, `relaxed`, `recommended`. You can also extend from local files or combine multiple:

```json
{
  "extends": ["strict", "./team-overrides.json"]
}
```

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

Rules can also be published as npm packages and loaded by name:

```bash
npx claude-md-lint --rules-dir @myorg/claude-lint-rules
```

## Multi-Format Agent Config Support

In addition to CLAUDE.md, the linter auto-detects and can lint other agent configuration formats:

- `.cursorrules` (Cursor)
- `.github/copilot-instructions.md` (GitHub Copilot)
- `.windsurfrules` (Windsurf)

Use `--format <fmt>` to target a specific format, or let the tool auto-detect.

## Editor Integration (LSP)

The `--lsp` flag starts a Language Server Protocol server over stdin/stdout. This provides real-time diagnostics in editors that support LSP (VS Code, Neovim, etc.).

## Watch Mode

The `--watch` flag monitors CLAUDE.md, README.md, `.claude/`, and config files for changes, automatically re-linting on save with a 300ms debounce.

## CI Integration

Use `--fail-under` and `--sarif` for CI pipelines. A GitHub Action workflow is included at `.github/workflows/claude-md-lint.yml`.

Generate CI templates for your platform with `--ci`:

```bash
npx claude-md-lint --ci github    # GitHub Actions
npx claude-md-lint --ci gitlab    # GitLab CI
npx claude-md-lint --ci bitbucket # Bitbucket Pipelines
npx claude-md-lint --ci circle    # CircleCI
```

Use `--github-comment` to automatically post the scorecard as a comment on the current PR (requires the `gh` CLI).

A pre-commit hook config is also available at `.pre-commit-hooks.yaml`.

## Score Tracking

Track scores over time with the history feature:

```bash
npx claude-md-lint --history-save    # Record current score
npx claude-md-lint --history-show    # Display trend with sparkline
```

## Grading Scale

- **A**: 90-100
- **B**: 80-89
- **C**: 70-79
- **D**: 60-69
- **F**: Below 60

## Requirements

- Node.js >=18.0.0
- Zero external dependencies

## License

MIT
