'use strict';

// Each keyword may be followed by an optional rule name and an optional
// free-text rationale before the closing '-->' (rationale must not contain
// '>'), e.g. <!-- lint-disable-line secret-exposure (documented dummy key) -->.
// The (?![\w-]) guard keeps 'lint-disable' from matching inside
// 'lint-disable-line' regardless of check order.
const DISABLE_PATTERN = /<!--\s*lint-disable(?![\w-])(?:\s+([A-Za-z][\w-]*))?[^>]*-->/;
const ENABLE_PATTERN = /<!--\s*lint-enable(?![\w-])(?:\s+([A-Za-z][\w-]*))?[^>]*-->/;
const DISABLE_LINE_PATTERN = /<!--\s*lint-disable-line(?![\w-])(?:\s+([A-Za-z][\w-]*))?[^>]*-->/;
const DISABLE_NEXT_LINE_PATTERN = /<!--\s*lint-disable-next-line(?![\w-])(?:\s+([A-Za-z][\w-]*))?[^>]*-->/;

/**
 * Parses inline suppression comments from markdown content.
 * Returns a function `isSuppressed(ruleName, lineNumber)` that checks
 * whether a given rule is suppressed at the given line.
 *
 * Supported comment formats:
 *   <!-- lint-disable rule-name -->       Block disable (until matching enable)
 *   <!-- lint-enable rule-name -->        Re-enable a disabled rule: ends only
 *                                         that rule's block disable; an active
 *                                         wildcard disable keeps suppressing
 *                                         every rule, including this one
 *   <!-- lint-disable -->                 Disable ALL rules
 *   <!-- lint-enable -->                  Re-enable ALL rules: ends every
 *                                         active block disable, wildcard and
 *                                         rule-specific alike
 *   <!-- lint-disable-line rule-name -->  Disable for current line only
 *   <!-- lint-disable-next-line rule-name --> Disable for next line only
 */
function parseSuppressions(content) {
  const lines = content.split('\n');

  // Track block-level suppressions: Map<ruleName|'*', Set<lineNumber>>
  const suppressedLines = new Map();

  // Track active block-level disables
  const activeDisables = new Map(); // ruleName|'*' -> true

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNumber = i + 1;

    // Check for disable-next-line
    const dnlMatch = line.match(DISABLE_NEXT_LINE_PATTERN);
    if (dnlMatch) {
      const rule = dnlMatch[1] || '*';
      addSuppression(suppressedLines, rule, lineNumber + 1);
      continue;
    }

    // Check for disable-line
    const dlMatch = line.match(DISABLE_LINE_PATTERN);
    if (dlMatch) {
      const rule = dlMatch[1] || '*';
      addSuppression(suppressedLines, rule, lineNumber);
      continue;
    }

    // Check for block enable (must check before disable to handle same-line)
    const enMatch = line.match(ENABLE_PATTERN);
    if (enMatch) {
      const rule = enMatch[1] || '*';
      if (rule === '*') {
        // Bare enable ends every active disable, rule-specific ones included.
        activeDisables.clear();
      } else {
        // Rule-specific enable ends only that rule's disable; a wildcard
        // disable, if active, continues to suppress this rule too.
        activeDisables.delete(rule);
      }
      continue;
    }

    // Check for block disable
    const disMatch = line.match(DISABLE_PATTERN);
    if (disMatch) {
      const rule = disMatch[1] || '*';
      activeDisables.set(rule, true);
      continue;
    }

    // Add current line to suppressed set for all active block disables
    for (const rule of activeDisables.keys()) {
      addSuppression(suppressedLines, rule, lineNumber);
    }
  }

  return function isSuppressed(ruleName, lineNumber) {
    // Check specific rule suppression
    const ruleSet = suppressedLines.get(ruleName);
    if (ruleSet && ruleSet.has(lineNumber)) return true;

    // Check wildcard suppression
    const allSet = suppressedLines.get('*');
    if (allSet && allSet.has(lineNumber)) return true;

    return false;
  };
}

function addSuppression(map, rule, lineNumber) {
  if (!map.has(rule)) {
    map.set(rule, new Set());
  }
  map.get(rule).add(lineNumber);
}

module.exports = { parseSuppressions };
