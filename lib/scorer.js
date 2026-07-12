'use strict';

const fs = require('fs');
const path = require('path');
const { parseSuppressions } = require('./suppression');
const { normalizeDetail, renderDetail } = require('./rule-utils');

const REQUIRED_RULE_FIELDS = ['name', 'description', 'severity', 'maxPoints', 'check'];

const RULE_CATEGORIES = {
  'validation-commands': 'correctness',
  'validation-command-integrity': 'correctness',
  'link-path-validation': 'correctness',
  'mcp-reference-integrity': 'correctness',
  'cross-file-consistency': 'consistency',
  'duplication-detection': 'consistency',
  'staleness-signals': 'maintainability',
  'directory-structure': 'maintainability',
  'dangerous-command-patterns': 'security',
  'secret-exposure': 'security',
  'scope-escape-detection': 'security',
  'security-invariants': 'security',
  'context-budget': 'efficiency',
  'tier-separation': 'efficiency',
  'common-tasks': 'guidance',
  'error-handling-guidance': 'guidance',
  'gotchas-and-constraints': 'guidance',
  'testing-guidance': 'guidance',
  'instruction-signaling': 'style',
  'one-instruction-per-bullet': 'style',
  'positive-negative-examples': 'style',
  'readability': 'style',
  'section-ordering': 'style',
};

/**
 * Loads all built-in rule modules from the rules/ directory.
 */
function loadRules() {
  const rulesDir = path.join(__dirname, 'rules');
  const files = fs.readdirSync(rulesDir).filter((f) => f.endsWith('.js')).sort();
  return files.map((f) => require(path.join(rulesDir, f)));
}

/**
 * Loads custom rule modules from an external directory or npm package.
 * Package names are resolved from the linted project (basePath) and the
 * invocation directory, not just this file's own install tree — under npx
 * or global installs the linter lives outside the project's node_modules.
 * Validates each rule has the required interface before accepting it.
 * Anything that cannot be resolved prints a warning instead of silently
 * loading nothing.
 */
function loadCustomRules(rulesDir, basePath) {
  if (!rulesDir) return [];

  let resolved = path.resolve(rulesDir);

  // Support npm package names: if not a path, try resolving as a module
  if (!fs.existsSync(resolved) && !rulesDir.startsWith('.') && !rulesDir.startsWith('/')) {
    const searchPaths = [];
    if (basePath) searchPaths.push(path.resolve(basePath));
    searchPaths.push(process.cwd());

    let pkgMain = null;
    try {
      pkgMain = require.resolve(rulesDir, { paths: searchPaths });
    } catch (err) {
      try {
        // Fall back to default resolution (the linter's own install tree)
        pkgMain = require.resolve(rulesDir);
      } catch (err2) {
        console.error(`\x1b[33mWarning:\x1b[0m Could not load custom rules "${rulesDir}": not an existing path or resolvable npm package`);
        return [];
      }
    }
    const pkgDir = path.dirname(pkgMain);
    if (fs.existsSync(pkgDir)) {
      resolved = pkgDir;
    }
  }

  if (!fs.existsSync(resolved)) {
    console.error(`\x1b[33mWarning:\x1b[0m Custom rules path "${rulesDir}" does not exist`);
    return [];
  }

  const stat = fs.statSync(resolved);
  let files;

  if (stat.isDirectory()) {
    files = fs.readdirSync(resolved).filter((f) => f.endsWith('.js')).sort();
  } else if (stat.isFile() && resolved.endsWith('.js')) {
    // Single file rule
    files = [path.basename(resolved)];
    resolved = path.dirname(resolved);
  } else {
    console.error(`\x1b[33mWarning:\x1b[0m Custom rules path "${rulesDir}" is not a directory or .js file`);
    return [];
  }

  const rules = [];
  for (const f of files) {
    try {
      const rule = require(path.join(resolved, f));
      const validation = validateRule(rule, f);
      if (validation.valid) {
        rule._custom = true;
        rules.push(rule);
      } else {
        console.error(`\x1b[33mWarning:\x1b[0m Skipping ${f}: ${validation.reason}`);
      }
    } catch (err) {
      console.error(`\x1b[33mWarning:\x1b[0m Failed to load custom rule ${f}: ${err.message}`);
    }
  }

  return rules;
}

/**
 * Validates that a rule module exports the required interface.
 */
function validateRule(rule, filename) {
  if (!rule || typeof rule !== 'object') {
    return { valid: false, reason: 'Module does not export an object' };
  }

  for (const field of REQUIRED_RULE_FIELDS) {
    if (!(field in rule)) {
      return { valid: false, reason: `Missing required field: ${field}` };
    }
  }

  if (typeof rule.check !== 'function') {
    return { valid: false, reason: '"check" must be a function' };
  }

  if (typeof rule.maxPoints !== 'number' || rule.maxPoints < 0) {
    return { valid: false, reason: '"maxPoints" must be a non-negative number' };
  }

  if (!['error', 'warning', 'info'].includes(rule.severity)) {
    return { valid: false, reason: `Invalid severity: "${rule.severity}" (must be error, warning, or info)` };
  }

  return { valid: true };
}

/**
 * Runs all rules against the parsed context and returns a scorecard.
 * Supports config overrides, custom rules, and inline suppressions.
 */
function score(context, options = {}) {
  const { config = {}, customRulesDir = null } = options;
  const ruleConfig = config.rules || {};
  const ignoredRules = config.ignore || [];

  let rules = loadRules();

  // Load custom rules if a directory was specified
  if (customRulesDir) {
    rules = rules.concat(loadCustomRules(customRulesDir, context.repoPath));
  }

  // Parse inline suppressions per file: a suppression comment only applies
  // to findings located in the file that contains the comment.
  const suppressionIndex = buildSuppressionIndex(context);

  const results = [];
  let totalScore = 0;
  let totalMaxPoints = 0;

  for (const rule of rules) {
    // Skip disabled or ignored rules
    const rc = ruleConfig[rule.name] || {};
    if (rc.enabled === false || ignoredRules.includes(rule.name)) continue;

    // Allow config to override maxPoints
    const maxPoints = rc.maxPoints != null ? rc.maxPoints : rule.maxPoints;

    // Sandboxed rule execution — a crashing rule must not inflate the grade,
    // and must not tank it either: it is surfaced and excluded from scoring.
    let result;
    let errored = false;
    try {
      result = rule.check(context);
    } catch (err) {
      console.error(`\x1b[33mWarning:\x1b[0m Rule "${rule.name}" threw an error: ${err.message}`);
      errored = true;
      result = {
        passed: false,
        score: 0,
        message: `Rule crashed and was excluded from scoring: ${err.message}`,
        details: [],
      };
    }

    // Normalize details to {file, line, message, excerpt} and filter suppressed ones
    const normalizedDetails = (result.details || []).map((d) => normalizeDetail(d, suppressionIndex.primaryPath));
    const keptDetails = [];
    let suppressedCount = 0;
    for (const detailObj of normalizedDetails) {
      if (!errored && isDetailSuppressed(suppressionIndex, rule.name, detailObj)) {
        suppressedCount++;
      } else {
        keptDetails.push({ ...detailObj, text: renderDetail(detailObj, suppressionIndex.primaryPath) });
      }
    }

    // Recalculate score if suppressions removed violations. The restore is
    // computed in the rule's native point scale; overridden maxPoints are
    // applied afterwards by the scaling step.
    let adjustedScore = result.score;
    if (suppressedCount > 0 && result.score < rule.maxPoints) {
      const locatable = normalizedDetails.filter((d) => d.line != null).length;
      const keptLocatable = keptDetails.filter((d) => d.line != null).length;
      if (locatable > 0) {
        adjustedScore = keptLocatable === 0
          ? rule.maxPoints
          : Math.min(rule.maxPoints, Math.round(result.score + (suppressedCount / locatable) * (rule.maxPoints - result.score)));
      }
    }

    // Re-scale score if maxPoints was overridden
    const scaledScore =
      rc.maxPoints != null && rule.maxPoints > 0
        ? Math.round((adjustedScore / rule.maxPoints) * maxPoints)
        : adjustedScore;

    const passed = !errored && (result.passed || adjustedScore >= rule.maxPoints);
    const entry = {
      name: rule.name,
      description: rule.description,
      severity: rule.severity,
      category: rule.category || RULE_CATEGORIES[rule.name] || 'hygiene',
      maxPoints,
      score: Math.min(scaledScore, maxPoints),
      passed,
      errored,
      message: result.message,
      details: keptDetails,
      status: errored ? 'error' : getStatus({ passed, score: Math.min(scaledScore, maxPoints) }, { maxPoints }),
      custom: rule._custom || false,
    };

    if (!entry.errored) {
      totalScore += entry.score;
    }
    results.push(entry);
  }

  totalMaxPoints = results.reduce((sum, r) => sum + (r.errored ? 0 : r.maxPoints), 0);
  const finalScore = totalMaxPoints > 0 ? Math.round((totalScore / totalMaxPoints) * 100) : 0;
  const grade = calculateGrade(finalScore);

  return {
    grade,
    score: finalScore,
    totalPoints: totalScore,
    maxPoints: totalMaxPoints,
    results,
    categories: buildCategoryBreakdown(results),
    suggestions: generateSuggestions(results),
    files: buildFileBreakdown(context),
    primaryFile: buildPrimaryFile(context),
    detectedFormat: context.detectedFormat || 'claude',
    agentFileCount: context.agentFiles ? context.agentFiles.length : 0,
  };
}

/**
 * Builds per-file suppression checkers. Suppression comments only apply to
 * findings in the file that contains them, so a comment in CLAUDE.md can
 * never hide a finding in a scoped rule file (or vice versa).
 */
function buildSuppressionIndex(context) {
  const primaryPath = context.claudeMd
    ? (context.claudeMd.relativePath || 'CLAUDE.md')
    : null;
  const byFile = new Map();
  const add = (relativePath, content) => {
    if (!relativePath || typeof content !== 'string' || byFile.has(relativePath)) return;
    byFile.set(relativePath, parseSuppressions(content));
  };

  if (context.claudeMd) add(primaryPath, context.claudeMd.content);
  if (Array.isArray(context.ruleFiles)) {
    for (const ruleFile of context.ruleFiles) add(ruleFile.relativePath, ruleFile.content);
  }
  if (context.sourceGraph && Array.isArray(context.sourceGraph.sources)) {
    for (const source of context.sourceGraph.sources) add(source.relativePath, source.content);
  }

  return { primaryPath, byFile };
}

function isDetailSuppressed(index, ruleName, detailObj) {
  if (detailObj.line == null) return false;
  const file = detailObj.file || index.primaryPath;
  if (!file) return false;
  const checker = index.byFile.get(file);
  return checker ? checker(ruleName, detailObj.line) : false;
}

function buildCategoryBreakdown(results) {
  const categories = {};
  for (const result of results) {
    if (result.errored) continue;
    const name = result.category || 'hygiene';
    if (!categories[name]) {
      categories[name] = { score: 0, maxPoints: 0, percentage: 0, failed: 0, warnings: 0 };
    }
    categories[name].score += result.score;
    categories[name].maxPoints += result.maxPoints;
    if (result.status === 'fail') categories[name].failed++;
    if (result.status === 'warn') categories[name].warnings++;
  }
  for (const category of Object.values(categories)) {
    category.percentage = category.maxPoints > 0
      ? Math.round((category.score / category.maxPoints) * 100)
      : 0;
  }
  return categories;
}

function getStatus(result, rule) {
  if (result.passed && result.score === rule.maxPoints) return 'pass';
  if (result.passed) return 'warn';
  return 'fail';
}

function calculateGrade(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

/**
 * Generates the top 3 highest-impact improvement suggestions.
 */
function generateSuggestions(results) {
  const improvable = results
    .filter((r) => !r.errored && r.score < r.maxPoints)
    .map((r) => ({
      rule: r.name,
      impact: r.maxPoints - r.score,
      severity: r.severity,
      suggestion: getSuggestion(r),
    }))
    .sort((a, b) => {
      // Sort by impact descending, then by severity weight
      const severityWeight = { error: 3, warning: 2, info: 1 };
      const weightDiff = (severityWeight[b.severity] || 0) - (severityWeight[a.severity] || 0);
      return b.impact - a.impact || weightDiff;
    });

  return improvable.slice(0, 3);
}

function getSuggestion(result) {
  const suggestions = {
    'context-budget':
      'Trim the primary instruction file to under 150 lines. Move detailed guides to .claude/rules/ or README.md.',
    'validation-commands':
      'Add explicit build/test/lint commands (e.g., `npm test`, `make lint`) to the primary instruction file.',
    'validation-command-integrity':
      'Fix stale or unsafe validation commands so referenced scripts/files exist and failures are not suppressed.',
    'dangerous-command-patterns':
      'Remove dangerous shell patterns from agent instructions or rewrite them as explicit prohibitions.',
    'secret-exposure':
      'Remove secrets or secret-printing instructions from agent-facing files; use redacted templates instead.',
    'scope-escape-detection':
      'Keep agent instructions scoped to repository-safe paths and avoid policy-bypass guidance.',
    'mcp-reference-integrity':
      'Declare referenced MCP servers/tools in a repo manifest or remove stale references.',
    'tier-separation':
      'Move README-style content (project description, quickstart) to README.md and runbooks to skills.',
    'instruction-signaling':
      'Add MUST/SHOULD/MAY to instruction bullets to clarify whether they are mandatory or advisory.',
    'duplication-detection':
      'Remove content duplicated between the instruction file and README.md. Keep agent instructions in the instruction file only.',
    'one-instruction-per-bullet':
      'Split multi-instruction bullets into separate bullets, one instruction each.',
    'positive-negative-examples':
      'For each "DO NOT" rule, add guidance on what to do instead (e.g., "Instead, use...").',
    'directory-structure':
      'Rename vague rule files (rule1.md, misc.md) to descriptive names reflecting their purpose.',
    'staleness-signals':
      'Resolve or remove TODO/FIXME/placeholder text from instruction and rule files.',
    'security-invariants':
      'Add a security section covering secrets handling, .env files, and credential management.',
    'link-path-validation':
      'Fix or remove broken file/directory references in the instruction file.',
    'section-ordering':
      'Reorder sections: Commands > Architecture > Standards > Security > Testing.',
    'readability':
      'Break up long bullets (>200 chars), reduce nesting depth, and add headings to long sections.',
    'cross-file-consistency':
      'Update .claude/rules/ frontmatter globs to match your current directory structure.',
    'common-tasks':
      'Add a "Common Tasks" or "How to" section with step-by-step guidance for recurring development tasks.',
    'error-handling-guidance':
      'Add error handling patterns to the instruction file (e.g., graceful degradation, retry logic, exception conventions).',
    'gotchas-and-constraints':
      'Document project-specific gotchas, known constraints, or hard-won lessons to prevent repeated mistakes.',
    'testing-guidance':
      'Add testing guidance beyond test commands: mock patterns, fixture conventions, test isolation rules.',
  };

  return suggestions[result.name] || result.message;
}

/**
 * Builds per-file breakdown information.
 */
function buildFileBreakdown(context) {
  const files = [];
  const seen = new Set();

  if (context.claudeMd) {
    files.push({
      path: context.claudeMd.relativePath,
      lineCount: context.claudeMd.lineCount,
      type: 'root',
      format: context.detectedFormat || context.claudeMd.format || 'claude',
    });
    seen.add(context.claudeMd.relativePath);
  }

  if (context.readmeMd) {
    files.push({
      path: context.readmeMd.relativePath,
      lineCount: context.readmeMd.lineCount,
      type: 'readme',
    });
    seen.add(context.readmeMd.relativePath);
  }

  for (const rf of context.ruleFiles) {
    seen.add(rf.relativePath);
    files.push({
      path: rf.relativePath,
      lineCount: rf.lineCount,
      type: 'rule',
      hasFrontmatter: rf.frontmatter !== null,
    });
  }

  if (context.sourceGraph && Array.isArray(context.sourceGraph.sources)) {
    for (const source of context.sourceGraph.sources) {
      if (source.local) continue;
      if (seen.has(source.relativePath)) continue;
      files.push({
        path: source.relativePath,
        lineCount: source.lineCount,
        type: source.kind,
        format: source.format,
        vendor: source.vendor,
      });
      seen.add(source.relativePath);
    }
  }

  return files;
}

function buildPrimaryFile(context) {
  if (!context.claudeMd) return null;
  return {
    path: context.claudeMd.relativePath,
    lineCount: context.claudeMd.lineCount,
    format: context.detectedFormat || context.claudeMd.format || 'claude',
  };
}

module.exports = { score, loadRules, loadCustomRules, validateRule };
