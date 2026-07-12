'use strict';

const fs = require('fs');
const { detail } = require('../rule-utils');
const { resolveInsideRepoForAccess } = require('../path-utils');

const MAX_POINTS = 5;
// A grounded file mentions its primary toolchain, so it never scores below
// this on a real project. Kept above zero because grounding is advisory
// (severity: info), not a correctness gate.
const UNGROUNDED_SCORE = 2;

// Cap the single file we actually read (package.json) so a pathological
// manifest can never blow up memory. Existence is all we need for the rest.
const MAX_MANIFEST_BYTES = 256 * 1024;

module.exports = {
  name: 'repo-grounding',
  description: 'Instructions should reference the toolchain the repository actually uses',
  severity: 'info',
  category: 'guidance',
  maxPoints: MAX_POINTS,

  check(context) {
    // A machine/user-level contract documents machine policy, not a single
    // project's build system, so grounding against a toolchain does not apply.
    if (context.scope === 'machine') {
      return pass('Repo grounding waived for machine-scope instruction files');
    }

    if (!context.claudeMd) {
      // Missing instruction file is another rule's concern; nothing to ground.
      return pass('No agent instruction file to ground against the repository');
    }

    const detected = detectEcosystems(context.repoPath);
    if (detected.length === 0) {
      // Docs-only repo with no detectable toolchain: there is nothing concrete
      // to reference, so grounding is not expected.
      return pass('No detectable repository toolchain to ground instructions against');
    }

    const textRaw = String(context.claudeMd.content || '');
    const textLower = textRaw.toLowerCase();
    const referenced = detected.filter((eco) => eco.keywords.some((kw) => keywordMatches(textLower, textRaw, kw)));

    if (referenced.length > 0) {
      const names = referenced.map((eco) => eco.label).join(', ');
      return {
        passed: true,
        score: MAX_POINTS,
        message: `Instructions reference the repository's toolchain (${names})`,
        details: [detail(context.claudeMd, null, `Grounded in: ${names}`)],
      };
    }

    // Weak signals (e.g. an incidental .github/workflows dir) count toward
    // grounding when referenced, but can never trigger the dock on their own —
    // a manifest-less repo with only CI config has no toolchain the
    // instructions are obligated to mention.
    const strong = detected.filter((eco) => !eco.weak);
    if (strong.length === 0) {
      return pass('Only weak toolchain signals detected; grounding not required');
    }

    const names = strong.map((eco) => eco.label).join(', ');
    return {
      passed: false,
      score: UNGROUNDED_SCORE,
      message: 'Instructions do not reference any of the repository\'s detected toolchain',
      details: [
        detail(
          context.claudeMd,
          null,
          `Repository uses ${names}, but the instructions mention none of it`
        ),
        detail(context.claudeMd, null, 'Reference the real build/test tooling so agents run the right commands'),
      ],
    };
  },
};

function pass(message) {
  return { passed: true, score: MAX_POINTS, message, details: [] };
}

/**
 * Inspects concrete files under repoPath to determine which ecosystems the
 * repository actually uses. All access is containment-checked and wrapped so a
 * missing or unreadable file never throws. Only package.json is read (for its
 * script names); every other signal is a bounded existence check.
 */
function detectEcosystems(repoPath) {
  const detected = [];

  // Node / JavaScript / TypeScript
  const pkgRaw = safeRead(repoPath, 'package.json', MAX_MANIFEST_BYTES);
  if (pkgRaw !== null) {
    const keywords = [
      'npm', 'pnpm', 'yarn', 'npx', 'node', 'package.json', 'node_modules',
      'javascript', 'typescript', '.js', '.ts', '.mjs',
    ];
    try {
      const pkg = JSON.parse(pkgRaw);
      if (pkg && pkg.scripts && typeof pkg.scripts === 'object') {
        for (const [scriptName, scriptValue] of Object.entries(pkg.scripts)) {
          if (typeof scriptName === 'string' && scriptName.length > 0) keywords.push(scriptName);
          // The first token of a script value is the tool it invokes
          // ("vitest run" -> "vitest"); mentioning that tool is grounding.
          if (typeof scriptValue === 'string') {
            const tool = scriptValue.trim().split(/\s+/)[0];
            if (tool && !tool.includes('=')) keywords.push(tool);
          }
        }
      }
      // Dependency names are part of the toolchain vocabulary too
      // ("Run vitest before committing" with vitest in devDependencies).
      for (const depField of ['dependencies', 'devDependencies']) {
        if (pkg && pkg[depField] && typeof pkg[depField] === 'object') {
          for (const depName of Object.keys(pkg[depField])) {
            if (typeof depName === 'string' && depName.length > 0) keywords.push(depName);
          }
        }
      }
      if (pkg && typeof pkg.packageManager === 'string') {
        const pm = pkg.packageManager.split('@')[0].trim();
        if (pm) keywords.push(pm);
      }
    } catch (err) {
      // Malformed package.json still signals a Node project; keep base keywords.
    }
    detected.push({ label: 'Node.js/npm (package.json)', keywords });
  }

  // Python
  if (anyFileExists(repoPath, ['pyproject.toml', 'requirements.txt', 'setup.py', 'setup.cfg', 'Pipfile', 'tox.ini'])) {
    detected.push({
      label: 'Python (pyproject/requirements)',
      keywords: ['python', 'pip', 'pytest', 'uv', 'poetry', 'pipenv', 'tox', 'ruff', 'black', 'mypy', 'flake8', 'conda', 'virtualenv', 'venv', '.py'],
    });
  }

  // Rust
  if (fileExists(repoPath, 'Cargo.toml')) {
    detected.push({
      label: 'Rust (Cargo.toml)',
      keywords: ['cargo', 'rust', 'rustc', 'clippy', 'rustfmt', '.rs'],
    });
  }

  // Go — bare lowercase "go" is too common in prose, so only concrete
  // invocations, tool names, and the case-SENSITIVE capitalized language name
  // count ("Go" as a proper noun is a deliberate language reference).
  if (fileExists(repoPath, 'go.mod')) {
    detected.push({
      label: 'Go (go.mod)',
      keywords: [
        'golang', 'gofmt', 'gofumpt', 'golangci-lint',
        'go test', 'go build', 'go run', 'go mod', 'go vet', 'go generate', 'go install',
        '.go', /\bGo\b/,
      ],
    });
  }

  // Docker / containers
  if (anyFileExists(repoPath, ['Dockerfile', 'docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'])) {
    detected.push({
      label: 'Docker (Dockerfile/compose)',
      keywords: ['docker', 'container', 'compose', 'dockerfile', 'podman'],
    });
  }

  // Make
  if (anyFileExists(repoPath, ['Makefile', 'makefile', 'GNUmakefile'])) {
    detected.push({
      label: 'Make (Makefile)',
      keywords: ['make', 'makefile'],
    });
  }

  // GitHub Actions CI — a WEAK signal: workflows are incidental to many repos
  // (a manifest-less "node build.mjs" project still gets CI), so this can
  // satisfy grounding but never trigger the dock on its own.
  if (hasWorkflows(repoPath)) {
    detected.push({
      label: 'GitHub Actions CI (.github/workflows)',
      weak: true,
      keywords: ['ci', 'github actions', 'workflow', 'workflows', 'pipeline', '.github/workflows', 'actions'],
    });
  }

  return detected;
}

function keywordMatches(textLower, textRaw, keyword) {
  // RegExp keywords run against the RAW text (case-sensitive matches like
  // /\bGo\b/ for the language name).
  if (keyword instanceof RegExp) return keyword.test(textRaw);
  const kw = String(keyword).toLowerCase();
  if (kw === '') return false;
  // Pure word-character keywords use word boundaries so "node" does not match
  // "anode"; anything with punctuation/spaces (".py", "go test") is a substring.
  if (/^[a-z0-9_]+$/.test(kw)) {
    return new RegExp(`\\b${escapeRegExp(kw)}\\b`).test(textLower);
  }
  return textLower.includes(kw);
}

function fileExists(repoPath, relative) {
  const resolved = resolveInsideRepoForAccess(repoPath, relative);
  if (resolved === null) return false;
  try {
    return fs.existsSync(resolved) && fs.statSync(resolved).isFile();
  } catch (err) {
    return false;
  }
}

function anyFileExists(repoPath, relatives) {
  return relatives.some((relative) => fileExists(repoPath, relative));
}

function hasWorkflows(repoPath) {
  const dir = resolveInsideRepoForAccess(repoPath, '.github/workflows');
  if (dir === null) return false;
  try {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return false;
    return fs.readdirSync(dir).some((name) => /\.ya?ml$/i.test(name));
  } catch (err) {
    return false;
  }
}

function safeRead(repoPath, relative, maxBytes) {
  const resolved = resolveInsideRepoForAccess(repoPath, relative);
  if (resolved === null) return null;
  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return fs.readFileSync(resolved, 'utf8');
  } catch (err) {
    return null;
  }
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
