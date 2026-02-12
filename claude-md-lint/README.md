# claude-md-lint

A linter and scorer for CLAUDE.md documentation architecture in agent-maintained codebases.

## What It Does

Reads a repository's CLAUDE.md file(s) and `.claude/` directory structure, checks them against best-practice rules, and outputs a scorecard with a letter grade (A–F), rule-by-rule pass/fail, and actionable suggestions.

## Usage

```bash
# Lint the current directory
npx claude-md-lint

# Lint a specific directory
npx claude-md-lint ./my-project

# JSON output for CI/automation
npx claude-md-lint --json

# Verbose output showing triggering lines
npx claude-md-lint --verbose
```

## Rules Checked

| Rule | Points | Description |
|------|--------|-------------|
| context-budget | 10 | Root CLAUDE.md ≤150 lines, rule files ≤80 lines |
| validation-commands | 15 | At least one build/test/lint command present |
| tier-separation | 10 | No README-style or runbook content in CLAUDE.md |
| instruction-signaling | 10 | Rules use MUST/SHOULD/MAY signaling |
| duplication-detection | 10 | No significant overlap with README.md |
| one-instruction-per-bullet | 10 | Each bullet contains a single instruction |
| positive-negative-examples | 10 | Prohibitive rules include positive guidance |
| directory-structure | 10 | Rule files have descriptive names and valid frontmatter |
| staleness-signals | 5 | No TODOs, FIXMEs, or placeholders |
| security-invariants | 10 | Secrets/credentials handling is documented |

## Grading Scale

- **A**: 90–100
- **B**: 80–89
- **C**: 70–79
- **D**: 60–69
- **F**: Below 60

## Requirements

- Node.js ≥14.0.0
- Zero external dependencies

## License

MIT
