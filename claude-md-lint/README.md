# claude-md-lint

A linter and scorer for CLAUDE.md documentation architecture in agent-maintained codebases.

## What It Does

Reads a repository's CLAUDE.md file(s) and `.claude/` directory structure, checks them against best-practice rules, and outputs a scorecard with a letter grade (A-F), rule-by-rule pass/fail, and actionable suggestions.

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

# Fail CI if score drops below threshold
npx claude-md-lint --fail-under 90

# Load custom rules from a directory
npx claude-md-lint --rules-dir ./my-rules

# Lint monorepo (discovers CLAUDE.md in subdirectories)
npx claude-md-lint --recursive

# Save/compare score baselines
npx claude-md-lint --baseline-save
npx claude-md-lint --baseline-compare

# Generate a CLAUDE.md scaffold for a new project
npx claude-md-lint --init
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

## CI Integration

Use `--fail-under` and `--sarif` for CI pipelines. A GitHub Action workflow is included at `.github/workflows/claude-md-lint.yml`.

A pre-commit hook config is also available at `.pre-commit-hooks.yaml`.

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
