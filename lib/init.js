'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Generates a CLAUDE.md scaffold tailored to the detected project characteristics.
 */
function generateScaffold(repoPath) {
  const detected = detectProject(repoPath);
  const sections = [];

  sections.push(`# CLAUDE.md — ${detected.name}\n`);

  // Validation commands
  sections.push('## Validation Commands\n');
  if (detected.commands.length > 0) {
    for (const cmd of detected.commands) {
      sections.push(`- You MUST run ${cmd.description}: \`${cmd.command}\``);
    }
  } else {
    sections.push('- You MUST run tests before committing: `npm test`');
    sections.push('- You SHOULD run the linter: `npm run lint`');
  }
  sections.push('');

  // Architecture
  sections.push('## Architecture\n');
  sections.push(`- The main entry point is \`${detected.entryPoint}\``);
  if (detected.srcDir) {
    sections.push(`- Source code lives in \`${detected.srcDir}/\``);
  }
  if (detected.testDir) {
    sections.push(`- Tests live in \`${detected.testDir}/\``);
  }
  sections.push('');

  // Code Standards
  sections.push('## Code Standards\n');
  if (detected.language === 'typescript') {
    sections.push('- You MUST ensure TypeScript compiles without errors before committing');
    sections.push('- You SHOULD use explicit types for function parameters and return values');
  } else if (detected.language === 'python') {
    sections.push('- You MUST follow PEP 8 style conventions');
    sections.push('- You SHOULD use type hints for function signatures');
  } else if (detected.language === 'rust') {
    sections.push('- You MUST ensure `cargo clippy` passes without warnings');
    sections.push('- You SHOULD follow Rust naming conventions (snake_case)');
  } else if (detected.language === 'go') {
    sections.push('- You MUST ensure `go vet` passes without issues');
    sections.push('- You SHOULD follow Go naming conventions');
  } else {
    sections.push('- You MUST NOT introduce external dependencies without discussion');
    sections.push('- You SHOULD keep functions focused on a single responsibility');
  }
  sections.push('');

  // Error Handling
  sections.push('## Error Handling\n');
  sections.push('- You MUST handle errors gracefully; instead, return meaningful error messages');
  sections.push('- You MUST NOT expose stack traces to end users; instead, log them and show a user-friendly message');
  sections.push('');

  // Security
  sections.push('## Security\n');
  sections.push('- API keys, tokens, and credentials MUST NEVER appear in source code');
  sections.push('- You MUST NOT commit .env files to version control; instead, use a template with sample values');
  sections.push('- You MUST NOT log or expose sensitive data; instead, redact secrets in output');
  sections.push('- You SHOULD treat all external input as untrusted');
  sections.push('');

  return sections.join('\n');
}

/**
 * Detects project characteristics by examining files in the repo root.
 */
function detectProject(repoPath) {
  const result = {
    name: path.basename(repoPath),
    language: 'javascript',
    entryPoint: 'index.js',
    srcDir: null,
    testDir: null,
    commands: [],
  };

  const exists = (f) => fs.existsSync(path.join(repoPath, f));
  const readJson = (f) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(repoPath, f), 'utf8'));
    } catch (e) {
      return null;
    }
  };

  // Detect language and build system
  if (exists('Cargo.toml')) {
    result.language = 'rust';
    result.entryPoint = 'src/main.rs';
    result.srcDir = 'src';
    result.commands.push(
      { command: 'cargo build', description: 'build' },
      { command: 'cargo test', description: 'tests' },
      { command: 'cargo clippy', description: 'linter' }
    );
  } else if (exists('go.mod')) {
    result.language = 'go';
    result.entryPoint = 'main.go';
    result.commands.push(
      { command: 'go build ./...', description: 'build' },
      { command: 'go test ./...', description: 'tests' },
      { command: 'go vet ./...', description: 'linter' }
    );
  } else if (exists('pyproject.toml') || exists('setup.py') || exists('requirements.txt')) {
    result.language = 'python';
    result.entryPoint = 'main.py';
    result.commands.push({ command: 'pytest', description: 'tests' });
    if (exists('pyproject.toml')) {
      result.commands.push({ command: 'ruff check .', description: 'linter' });
    }
  } else if (exists('tsconfig.json')) {
    result.language = 'typescript';
    result.entryPoint = 'src/index.ts';
    result.srcDir = 'src';
    result.commands.push({ command: 'tsc --noEmit', description: 'type checking' });
  } else if (exists('Makefile')) {
    result.commands.push(
      { command: 'make build', description: 'build' },
      { command: 'make test', description: 'tests' }
    );
  }

  // Detect Node.js project specifics
  const pkg = readJson('package.json');
  if (pkg) {
    result.name = pkg.name || result.name;
    if (pkg.main) result.entryPoint = pkg.main;
    if (pkg.scripts) {
      if (pkg.scripts.test && !result.commands.some((c) => c.description === 'tests')) {
        result.commands.push({ command: 'npm test', description: 'tests' });
      }
      if (pkg.scripts.lint && !result.commands.some((c) => c.description === 'linter')) {
        result.commands.push({ command: 'npm run lint', description: 'linter' });
      }
      if (pkg.scripts.build && !result.commands.some((c) => c.description === 'build')) {
        result.commands.push({ command: 'npm run build', description: 'build' });
      }
    }
  }

  // Detect common directories
  if (exists('src')) result.srcDir = result.srcDir || 'src';
  if (exists('lib')) result.srcDir = result.srcDir || 'lib';
  if (exists('test')) result.testDir = 'test';
  if (exists('tests')) result.testDir = 'tests';
  if (exists('__tests__')) result.testDir = '__tests__';

  return result;
}

/**
 * Writes the scaffold to CLAUDE.md if it doesn't already exist.
 * Returns { created, path, message }.
 */
function initProject(repoPath) {
  const claudeMdPath = path.join(repoPath, 'CLAUDE.md');
  if (fs.existsSync(claudeMdPath)) {
    return {
      created: false,
      path: claudeMdPath,
      message: 'CLAUDE.md already exists. Use --force to overwrite.',
    };
  }

  const content = generateScaffold(repoPath);
  fs.writeFileSync(claudeMdPath, content, 'utf8');

  return {
    created: true,
    path: claudeMdPath,
    message: `Created CLAUDE.md with ${content.split('\n').length} lines`,
  };
}

/**
 * Generates a CI template for the given provider.
 * Supported providers: github, gitlab, bitbucket, circle.
 */
function generateCITemplate(provider) {
  const templates = {
    github: `name: claude-md-lint

on:
  push:
    paths:
      - 'CLAUDE.md'
      - 'AGENTS.md'
      - 'GEMINI.md'
      - '.cursorrules'
      - '.windsurfrules'
      - '.claude/**'
      - '.github/copilot-instructions.md'
      - '.github/instructions/**'
      - '.cursor/rules/**'
      - '.cursor/mcp.json'
      - '.mcp.json'
      - 'mcp.json'
      - '.claude-lint.json'
      - '.claude-lint.js'
      - 'claude-lint.config.json'
  pull_request:
    paths:
      - 'CLAUDE.md'
      - 'AGENTS.md'
      - 'GEMINI.md'
      - '.cursorrules'
      - '.windsurfrules'
      - '.claude/**'
      - '.github/copilot-instructions.md'
      - '.github/instructions/**'
      - '.cursor/rules/**'
      - '.cursor/mcp.json'
      - '.mcp.json'
      - 'mcp.json'
      - '.claude-lint.json'
      - '.claude-lint.js'
      - 'claude-lint.config.json'

permissions:
  actions: read
  contents: read
  security-events: write

jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Run agent instruction lint
        run: npx claude-md-lint . --preset core --fail-under 90 --sarif > results.sarif
      - name: Upload SARIF
        if: always()
        continue-on-error: true
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: results.sarif
`,

    gitlab: `claude-md-lint:
  image: node:20-slim
  stage: test
  only:
    changes:
      - CLAUDE.md
      - AGENTS.md
      - GEMINI.md
      - .cursorrules
      - .windsurfrules
      - .claude/**/*
      - .github/copilot-instructions.md
      - .github/instructions/**/*
      - .cursor/rules/**/*
      - .cursor/mcp.json
      - .mcp.json
      - mcp.json
      - .claude-lint.json
      - .claude-lint.js
      - claude-lint.config.json
  script:
    - npx claude-md-lint . --preset core --fail-under 90
  allow_failure: false
`,

    bitbucket: `pipelines:
  default:
    - step:
        name: agent-lint
        image: node:20-slim
        script:
          - npx claude-md-lint . --preset core --fail-under 90
        condition:
          changesets:
            includePaths:
              - "CLAUDE.md"
              - "AGENTS.md"
              - "GEMINI.md"
              - ".cursorrules"
              - ".windsurfrules"
              - ".claude/**"
              - ".github/copilot-instructions.md"
              - ".github/instructions/**"
              - ".cursor/rules/**"
              - ".cursor/mcp.json"
              - ".mcp.json"
              - "mcp.json"
              - ".claude-lint.json"
              - ".claude-lint.js"
              - "claude-lint.config.json"
`,

    circle: `version: 2.1

jobs:
  agent-lint:
    docker:
      - image: cimg/node:20.0
    steps:
      - checkout
      - run:
          name: Run agent instruction lint
          command: npx claude-md-lint . --preset core --fail-under 90

workflows:
  lint:
    jobs:
      - agent-lint
`,
  };

  return templates[provider] || null;
}

/**
 * Returns the default filename for each CI provider template.
 */
function getCITemplateFilename(provider) {
  const filenames = {
    github: '.github/workflows/claude-md-lint.yml',
    gitlab: '.gitlab-ci.yml',
    bitbucket: 'bitbucket-pipelines.yml',
    circle: '.circleci/config.yml',
  };
  return filenames[provider] || null;
}

module.exports = { generateScaffold, detectProject, initProject, generateCITemplate, getCITemplateFilename };
