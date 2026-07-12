# Changelog

All notable changes to `claude-md-lint` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - 2026-07-11

Major release. The linter is now positioned as trust-gate infrastructure — it
runs in a pre-commit hook on every tracked repo — so this round prioritized
correctness, safe-by-default behavior, and never-hang robustness over new
surface area. The breaking changes below all tighten the security boundary
around linting untrusted repositories.

### Breaking

- **Configuration is JSON-only.** A repo's `.claude-lint.js` (and any `.js`
  `extends` target) is no longer loaded or executed. Loading config from the
  linted repo meant running that repo's code; config is now parsed as data
  from `.claude-lint.json` only. Migrate any `.js` config to JSON.
- **`require('claude-md-lint')` no longer runs the CLI.** The package `main`
  now points at `lib/api.js`, which exports a programmatic API. Previously
  requiring the package executed the command-line entry point as a side
  effect. Invoke the CLI via the `claude-md-lint` / `agent-lint` bin or
  `node index.js` instead.
- **Rule `details` are structured objects, not strings.** Each detail is now
  `{ file, line, message, excerpt }` (produced by the `detail()` helper in
  `lib/rule-utils.js`). Custom rules that returned plain-string details keep
  working — strings are accepted and attributed to the primary instruction
  file — but consumers reading `details` should expect objects.

### Added

- **Scope-awareness (`--scope machine`).** Machine- or user-level contract
  files (for example a `~/Projects/CLAUDE.md` governing a whole dev machine)
  are linted differently from repo files: absolute and `~/` paths are
  validated for existence instead of flagged as escapes, and the
  validation-commands requirement is waived. Policy-bypass and
  failure-suppression checks stay active in both scopes.
- **`instruction-contradictions` rule.** Detects the most damaging
  multi-surface failure: a command prohibited on one instruction surface but
  instructed on another (plus package-manager polarity conflicts).
- **`actionability` rule.** Flags vague or vacuous instruction bullets
  ("write clean code", "follow best practices") that give the agent nothing
  verifiable to act on.
- **`repo-grounding` rule.** Flags instruction files that never reference the
  repository's real toolchain — a signal of generic boilerplate copied in
  from elsewhere. Waived under machine scope.
- **`--skip-if-absent`.** Exit cleanly when no agent instruction file is
  present, so the pre-commit gate does not fail repos that have not adopted a
  CLAUDE.md yet.
- **Structured rule details.** The `{ file, line, message, excerpt }` shape
  makes SARIF locations, inline suppressions, and `--diff` filtering precise.
- **Programmatic API (`lib/api.js`).** Import and run the linter from Node
  without shelling out to the CLI.
- **Subproject scores in JSON and SARIF.** Recursive/monorepo runs now report
  per-subproject scores in machine-readable output.

### Fixed

- SARIF artifact URIs are now correct, repository-relative locations.
- Cross-file rule suppressions are honored for findings anchored to files
  other than the primary instruction file.
- LSP server byte framing (Content-Length) is computed correctly for
  multi-byte content.
- Watch mode survives atomic-save (rename-over) editors instead of losing the
  watched file.
- `--fix` no longer corrupts fenced code blocks when rewriting surrounding
  content.
- Git-hook installation works from linked worktrees, writing to the common
  git directory git actually reads.
- Secret redaction in output no longer leaks the value it was redacting.
- Many rule false positives eliminated (fenced-code and
  negating-context awareness across rules).

### Security

- **Config-load RCE closed.** Because config is now JSON-only and `.js`
  config/`extends` targets are never executed, linting an untrusted repo can
  no longer run that repo's code through its configuration.
- **Machine scope is CLI-only.** `--scope machine` (which waives some checks)
  cannot be set through a repo's own config — only via the command line — so
  a linted repo cannot grant itself machine scope and waive its own trust
  gate. A CI trust gate over third-party repos stays repo-scoped regardless
  of what the repo ships.

[2.0.0]: https://github.com/ktlyman/linter/releases/tag/v2.0.0
