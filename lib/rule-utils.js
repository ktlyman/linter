'use strict';

function getPrimaryFileLabel(context) {
  if (context && context.claudeMd && context.claudeMd.relativePath) {
    return context.claudeMd.relativePath;
  }
  return 'agent instruction file';
}

function getInstructionSources(context, options = {}) {
  const includeKinds = options.includeKinds || ['memory', 'scoped-rule', 'subagent', 'skill'];
  const sources = context && context.sourceGraph && Array.isArray(context.sourceGraph.sources)
    ? context.sourceGraph.sources.filter((source) => includeKinds.includes(source.kind) && source.content)
    : [];

  if (sources.length > 0) return sources;

  const fallback = [];
  if (context && context.claudeMd) {
    fallback.push({
      id: context.claudeMd.relativePath || 'CLAUDE.md',
      relativePath: context.claudeMd.relativePath || 'CLAUDE.md',
      kind: 'memory',
      vendor: context.detectedFormat || 'claude',
      content: context.claudeMd.content,
      lines: context.claudeMd.lines || context.claudeMd.content.split('\n'),
      lineCount: context.claudeMd.lineCount,
    });
  }
  if (context && Array.isArray(context.ruleFiles)) {
    for (const ruleFile of context.ruleFiles) {
      fallback.push({
        id: ruleFile.relativePath,
        relativePath: ruleFile.relativePath,
        kind: 'scoped-rule',
        vendor: 'claude',
        content: ruleFile.content,
        lines: ruleFile.lines || ruleFile.content.split('\n'),
        lineCount: ruleFile.lineCount,
      });
    }
  }
  return fallback;
}

function hasNegatingContext(line) {
  return /\b(must\s+not|should\s+not|do\s+not|don't|never|avoid|forbid(?:den)?|disallow(?:ed)?|not\s+allowed|no\s+need\s+to|instead\s+of|rather\s+than|block(?:ed|ing)?|deny|denied)\b/i.test(line);
}

function truncate(str, len) {
  const value = String(str || '').trim();
  return value.length > len ? value.slice(0, len) + '...' : value;
}

function detail(source, lineNumber, message, text) {
  const prefix = source && source.relativePath ? `${source.relativePath}: ` : '';
  const suffix = text ? ` "${truncate(text, 90)}"` : '';
  return `[line ${lineNumber}] ${prefix}${message}${suffix}`;
}

function uniqueBy(items, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = keyFn(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

module.exports = {
  getPrimaryFileLabel,
  getInstructionSources,
  hasNegatingContext,
  truncate,
  detail,
  uniqueBy,
};
