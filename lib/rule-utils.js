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
      lines: context.claudeMd.lines || (typeof context.claudeMd.content === 'string' ? context.claudeMd.content.split('\n') : []),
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
        lines: ruleFile.lines || (typeof ruleFile.content === 'string' ? ruleFile.content.split('\n') : []),
        lineCount: ruleFile.lineCount,
      });
    }
  }
  return fallback;
}

const NEGATION_WORDS = /\b(must\s+not|should\s+not|do\s+not|don't|never|avoid|forbid(?:den)?|disallow(?:ed)?|not\s+allowed|no\s+need\s+to|instead\s+of|rather\s+than|block(?:ed|ing)?|deny|denied|prohibit(?:ed)?)\b/ig;
// Prohibition predicates that come AFTER the command ("`rm -rf /` is forbidden").
const TRAILING_PROHIBITION = /\b(?:is|are|being|remains?|stays?)\s+(?:forbidden|prohibited|not\s+allowed|disallowed|banned|off[-\s]limits)\b|\b(?:must|should)\s+not\b|\bis\s+never\b/i;

/**
 * Returns true when a negation plausibly governs the flagged content.
 *
 * When matchIndex is given, the check is clause-aware: only negations inside
 * the same clause as the flagged token count. A leading negation exempts
 * ("Never run `rm -rf /`"), as does a trailing prohibition predicate in the
 * same clause ("`rm -rf /` is forbidden"). A negation in a *different* clause
 * does not ("Do not skip CI; run `git reset --hard`" still flags the reset),
 * and idiomatic non-prohibitions ("don't hesitate/forget/worry to ...") never
 * count.
 */
function hasNegatingContext(line, matchIndex) {
  const s = String(line);

  let clauseStart = 0;
  let clauseEnd = s.length;
  if (matchIndex != null) {
    const separators = /;|\.\s|\?\s|!\s|,\s+(?:but|then|and)\s/g;
    let sep;
    while ((sep = separators.exec(s)) !== null) {
      if (sep.index < matchIndex) clauseStart = sep.index + sep[0].length;
      else { clauseEnd = sep.index; break; }
    }
  }

  const clause = s.slice(clauseStart, clauseEnd);
  const relIndex = matchIndex != null ? matchIndex - clauseStart : null;
  const before = relIndex != null ? clause.slice(0, relIndex) : clause;

  NEGATION_WORDS.lastIndex = 0;
  let match;
  while ((match = NEGATION_WORDS.exec(before)) !== null) {
    const following = before.slice(match.index + match[0].length);
    if (/^\s+(hesitate|forget|worry|panic|be\s+afraid)\b/i.test(following)) continue;
    return true;
  }

  if (relIndex != null && TRAILING_PROHIBITION.test(clause.slice(relIndex))) {
    return true;
  }

  return false;
}

function truncate(str, len) {
  const value = String(str || '').trim();
  return value.length > len ? value.slice(0, len) + '...' : value;
}

function detail(source, lineNumber, message, text) {
  return {
    file: source && source.relativePath ? source.relativePath : null,
    line: lineNumber != null ? lineNumber : null,
    message,
    excerpt: text ? truncate(text, 90) : null,
  };
}

/**
 * Normalizes a rule detail to the structured form {file, line, message, excerpt}.
 * Accepts structured objects (from detail()) or legacy strings; legacy
 * line-tagged strings ("[line N] ...") are attributed to the primary file.
 */
function normalizeDetail(raw, primaryPath) {
  if (raw && typeof raw === 'object') {
    return {
      file: raw.file || primaryPath || null,
      line: raw.line != null ? raw.line : null,
      message: raw.message || '',
      excerpt: raw.excerpt || null,
    };
  }
  const text = String(raw);
  const match = text.match(/^\[(?:line\s+)?(\d+)\]\s*(.*)$/);
  if (match) {
    return { file: primaryPath || null, line: parseInt(match[1], 10), message: match[2], excerpt: null };
  }
  return { file: null, line: null, message: text, excerpt: null };
}

/**
 * Renders a structured detail as the human-readable line used in terminal
 * and markdown output. Files other than the primary file are named.
 */
function renderDetail(detailObj, primaryPath) {
  const parts = [];
  if (detailObj.line != null) parts.push(`[line ${detailObj.line}]`);
  const fileLabel = detailObj.file && detailObj.file !== primaryPath ? `${detailObj.file}: ` : '';
  let text = `${parts.join(' ')}${parts.length > 0 ? ' ' : ''}${fileLabel}${detailObj.message}`;
  if (detailObj.excerpt) text += ` "${detailObj.excerpt}"`;
  return text;
}

/**
 * Returns a boolean per line marking lines inside fenced code blocks
 * (fence markers themselves included). Rules and fixers use this to avoid
 * treating code examples as instructions.
 */
function fencedLineMask(lines) {
  const mask = new Array(lines.length).fill(false);
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i].match(/^\s*(```+|~~~+)/);
    if (fence) {
      mask[i] = true;
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length) fence = null;
    } else if (open) {
      mask[i] = true;
      fence = open[1];
    }
  }
  return mask;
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
  normalizeDetail,
  renderDetail,
  fencedLineMask,
  uniqueBy,
};
