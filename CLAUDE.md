# CLAUDE.md — claude-md-lint

## Validation Commands

- You MUST run the linter on itself before committing: `node index.js .`
- You MUST verify JSON output works: `node index.js . --json`
- You MUST verify verbose output works: `node index.js . --verbose`
- You SHOULD verify core trust-gate output works: `node index.js . --preset core --fail-under 90`
- You SHOULD verify source discovery output works: `node index.js . --sources`
- You SHOULD verify local git hook status works: `node index.js . --hook-status`
- You MUST run the test suite before committing: `node --test test/*.test.js`
- You SHOULD run Node syntax check: `node --check index.js`

## Architecture

- The CLI entry point is `index.js` — it parses args and orchestrates parsing, scoring, and reporting
- `lib/parser.js` reads the repo structure (CLAUDE.md, AGENTS.md, other agent files, README.md, rule files) with monorepo support
- `lib/source-graph.js` discovers agent instruction surfaces (memory files, scoped rules, skills, hooks, MCP manifests) for graph-aware rules
- `lib/scorer.js` loads all rule modules (built-in and custom), aggregates category scores, and produces a letter grade
- `lib/reporter.js` formats scorecards and source reports for terminal (ANSI), JSON, Markdown, or SARIF
- `lib/config.js` loads optional JSON or JS configuration files for rule overrides
- `lib/fixer.js` applies automatic fixes for common issues (--fix)
- `lib/baseline.js` saves and compares score baselines for trend tracking
- `lib/init.js` generates CLAUDE.md scaffolds based on detected project characteristics
- `lib/git-hooks.js` installs, updates, inspects, and removes native local git hooks
- `lib/suppression.js` parses inline lint-disable comments for rule suppression
- `lib/explain.js` provides detailed rule explanations and examples
- `lib/watch.js` watches for file changes and re-runs the linter automatically
- `lib/lsp.js` implements a minimal Language Server Protocol server for editor integration
- Each rule lives in its own file under `lib/rules/` and exports a standard interface

## Common Tasks

### Adding a New Rule

1. Create a descriptive kebab-case rule file under `lib/rules/` with the standard rule interface
2. Add focused rule tests in `test/rules.test.js`, `test/new-rules.test.js`, or a dedicated test file
3. Confirm `loadRules()` still discovers the rule automatically and category scoring remains coherent
4. Update `lib/explain.js`, README.md, and self-lint guidance if the rule changes scoring behavior

### Adding a New Agent Format

1. Update `AGENT_FORMATS` and auto-detect order in `lib/parser.js`
2. Add parser tests for auto detection, explicit `--format`, and recursive discovery
3. Update reporter labels, SARIF location expectations, watch mode, README usage, and CLI help text

## Rule Module Interface

- Each rule MUST export: `name`, `description`, `severity`, `maxPoints`, and `check(context)`
- The `check` function MUST return `{ passed, score, message, details }`
- Severity MUST be one of: `error`, `warning`, `info`
- `maxPoints` SHOULD reflect the rule's relative importance within the current category-weighted score budget

## Code Standards

- You MUST use `'use strict'` at the top of every JS file
- You MUST use zero external dependencies — only Node built-ins (fs, path)
- You MUST NOT introduce dependencies in `package.json`; instead, use built-in modules
- You SHOULD keep functions small and focused on a single responsibility
- You SHOULD use descriptive variable names; prefer clarity over brevity

## Adding New Rules

- You MUST place new rule files in `lib/rules/` with a descriptive kebab-case filename
- You MUST NOT use generic filenames; instead, name the file after the rule's purpose
- You SHOULD follow existing rule modules as templates
- New rules MUST be automatically discovered by the scorer (no manual registration needed)

## Error Handling

- You MUST handle missing files gracefully — return meaningful error messages, not stack traces
- You SHOULD validate that the target path exists before parsing
- You MUST NOT crash on malformed markdown; instead, skip unparseable sections and report warnings

## Security

- You MUST NOT read or write files outside the target repository path; instead, resolve all paths relative to the target root
- You MUST NOT execute any commands from the files being linted; instead, treat file content as data only
- You SHOULD treat all file content as untrusted input
- API keys, tokens, and credentials MUST NEVER appear in source code or test fixtures
- You MUST NOT commit .env files to version control; instead, use a template with dummy values
- Secret values MUST NOT be logged or printed; instead, redact them in output
- You MUST NOT log or expose sensitive data from linted files; instead, truncate content in output

## Testing Changes

- You SHOULD lint this project against itself after every change: `node index.js .`
- You SHOULD verify the project scores an A grade on self-lint
- You MUST check `--json`, `--verbose`, `--preset core`, `--sources`, and `--hook-status` flags produce valid output
- You MUST run `node --test test/*.test.js` and ensure all tests pass before committing
- Tests SHOULD use temporary directories for filesystem fixtures and remove them before completion
- Tests SHOULD cover parser, reporter, and rule behavior with small inline fixtures instead of relying on unrelated real repo state
- Tests MUST include regression coverage for security-sensitive path handling when rules resolve linted-file references
- After making any changes to CLAUDE.md or rule files, you MUST run `node index.js .` and ensure the score remains an A; if it drops, fix the issues before proceeding

## Known Constraints

- This project MUST remain zero-dependency; instead, prefer conservative parsing with Node built-ins even when markdown or YAML parsing is imperfect
- Path handling MUST resolve references inside the target repository because linted content is untrusted
- Rule scoring SHOULD keep category weights intentional; update tests and README scoring docs when adding or reweighting built-in rules
- You SHOULD keep the public package name claude-md-lint for compatibility even though the parser supports multiple agent instruction formats
