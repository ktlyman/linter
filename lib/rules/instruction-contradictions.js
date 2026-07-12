'use strict';

const { getInstructionSources, hasNegatingContext, detail, fencedLineMask, uniqueBy } = require('../rule-utils');

const MAX_POINTS = 10;

const PROHIBITION = /\b(never|must\s+not|do\s+not|don't)\b/i;
const IMPERATIVE_CONTEXT = /\b(run|use|execute|invoke|call)\b/i;
const BULLET_STARTS_WITH_COMMAND = /^\s*(?:[-*+]|\d+[.)])\s*`/;
const BACKTICK_SPAN = /`([^`\n]+)`/g;

const PACKAGE_MANAGERS = ['pip', 'uv', 'poetry', 'npm', 'yarn', 'pnpm', 'bun'];
const PACKAGE_MANAGER_ECOSYSTEMS = [
  ['pip', 'uv', 'poetry'],
  ['npm', 'yarn', 'pnpm', 'bun'],
];
const MANAGER_ALTERNATION = PACKAGE_MANAGERS.join('|');

// "Python = uv", "packages = pnpm" — an exclusive assignment-style mandate.
const MANAGER_ASSIGNMENT = new RegExp(`\\b(?:python|node(?:\\.js)?|deps|dependencies|packages)\\s*=\\s*(${MANAGER_ALTERNATION})\\b`, 'i');
// "use pnpm, not npm" — an explicit either/or mandate naming the loser.
// The gap uses a single fixed-width `\s` (not `[^.;:]*?,?\s+`) immediately
// before "not": the old `[^.;:]*?` + `\s+` pair overlapped on whitespace and
// backtracked quadratically on a long line (e.g. `use uv ` + 5 MB of spaces),
// which could hang the commit gate. `[^.;:]*?\snot` matches the same clauses
// (whitespace must precede "not"; a leading comma is absorbed by the gap) in
// linear time.
const MANAGER_USE_NOT = new RegExp(`\\buse\\s+(?:${MANAGER_ALTERNATION})\\b[^.;:]*?\\snot\\s+(${MANAGER_ALTERNATION})\\b`, 'i');
// "only use uv" / "uv only" — an exclusivity mandate.
const MANAGER_ONLY = new RegExp(`\\bonly\\s+(?:use\\s+)?(${MANAGER_ALTERNATION})\\b|\\b(${MANAGER_ALTERNATION})\\s+only\\b`, 'i');
// "no pip", "never pip install", "do not use npm" — a direct prohibition in the
// same clause. The manager must not be immediately running a script (`npm test`);
// that is a script invocation, not a manager choice.
const MANAGER_NEGATION = new RegExp(`\\b(?:never|must\\s+not|do\\s+not|don't|no(?!\\s+need|\\s+longer))\\b[^.;:,]*?\\b(${MANAGER_ALTERNATION})\\b(?!\\s+(?:test|run|dev|build|start|exec|lint|watch))`, 'i');
// Subcommands that mark a package-manager token as a dependency operation (a
// real manager *choice*) rather than a script runner (`npm test`).
const MANAGER_INSTALL_SUBCOMMAND = /^(?:install|add|i|remove|rm|uninstall|sync|lock|update|upgrade)$/i;

module.exports = {
  name: 'instruction-contradictions',
  description: 'Detect instructions on one surface that contradict prohibitions on another (or the same) surface',
  severity: 'error',
  category: 'consistency',
  maxPoints: MAX_POINTS,

  check(context) {
    const commandProhibitions = [];
    const commandDirectives = [];
    const managerProhibitions = [];
    const managerDirectives = [];

    for (const source of collectSources(context)) {
      const lines = source.lines || source.content.split('\n');
      const fenced = fencedLineMask(lines);

      for (let i = 0; i < lines.length; i++) {
        if (fenced[i]) continue;
        const line = lines[i];
        const snippets = extractBacktickSpans(line);

        const prohibitionMatch = line.match(PROHIBITION);
        if (prohibitionMatch) {
          // Only the first snippet after the negating keyword is the prohibited
          // command; later snippets are usually the sanctioned alternative
          // ("never run X; instead run Y").
          const prohibited = snippets.find((snippet) => snippet.index > prohibitionMatch.index);
          if (prohibited) {
            const head = commandHead(prohibited.text);
            if (head) {
              commandProhibitions.push({
                source,
                lineNumber: i + 1,
                head,
                tokens: commandTokens(prohibited.text),
                text: prohibited.text,
                // A prohibition with a scoping qualifier after the snippet
                // ("Never `git push` directly to release") bans only that
                // narrow case and does not contradict a general directive.
                qualified: isQualifiedProhibition(line, prohibited.index + prohibited.text.length + 1),
              });
            }
          }
        } else if (
          snippets.length > 0 &&
          !hasNegatingContext(line) &&
          (IMPERATIVE_CONTEXT.test(line) || BULLET_STARTS_WITH_COMMAND.test(line))
        ) {
          for (const snippet of snippets) {
            const head = commandHead(snippet.text);
            if (!head) continue;
            commandDirectives.push({
              source,
              lineNumber: i + 1,
              head,
              tokens: commandTokens(snippet.text),
              text: snippet.text,
              line,
            });
          }
        }

        const bannedManagers = extractBannedManagers(line);
        for (const manager of bannedManagers) {
          managerProhibitions.push({ source, lineNumber: i + 1, manager });
        }
        if (bannedManagers.length === 0 && !hasNegatingContext(line) && !prohibitionMatch) {
          for (const snippet of snippets) {
            const manager = managerChoice(snippet.text);
            if (manager) {
              managerDirectives.push({
                source,
                lineNumber: i + 1,
                manager,
                text: snippet.text,
              });
            }
          }
        }
      }
    }

    const conflicts = [];

    for (const directive of commandDirectives) {
      for (const prohibition of commandProhibitions) {
        if (sameLocation(directive, prohibition)) continue;
        if (prohibition.head !== directive.head) continue;
        // A scoped prohibition ("never `git push` directly to release")
        // forbids only a narrow case and is complementary to a general
        // directive, so it is never treated as a contradiction.
        if (prohibition.qualified) continue;
        // The directive must cover every token of the prohibited snippet: a
        // blanket ban on `git push` conflicts with any variant, but a ban on
        // `git push --force` does not conflict with plain `git push`.
        if (!prohibition.tokens.every((token) => directive.tokens.includes(token))) continue;
        conflicts.push({
          source: directive.source,
          lineNumber: directive.lineNumber,
          key: `command:${directive.head}`,
          message: `Instruction \`${directive.text}\` conflicts with prohibition in ${prohibition.source.relativePath}:${prohibition.lineNumber}`,
          text: directive.text,
        });
      }
    }

    for (const directive of managerDirectives) {
      for (const prohibition of managerProhibitions) {
        if (sameLocation(directive, prohibition)) continue;
        if (prohibition.manager !== directive.manager) continue;
        conflicts.push({
          source: directive.source,
          lineNumber: directive.lineNumber,
          key: `manager:${directive.manager}`,
          message: `Instruction \`${directive.text}\` uses ${directive.manager}, which conflicts with prohibition in ${prohibition.source.relativePath}:${prohibition.lineNumber}`,
          text: directive.text,
        });
      }
    }

    const unique = uniqueBy(conflicts, (conflict) => `${conflict.source.relativePath}:${conflict.lineNumber}:${conflict.key}`);
    if (unique.length === 0) {
      return {
        passed: true,
        score: MAX_POINTS,
        message: 'No contradictions found across instruction surfaces',
        details: ['Checked prohibitions against directives across all agent instruction sources'],
      };
    }

    return {
      passed: false,
      score: Math.max(0, MAX_POINTS - unique.length * 5),
      message: `Found ${unique.length} contradiction(s) between instruction surfaces`,
      details: unique.map((conflict) => detail(
        conflict.source,
        conflict.lineNumber,
        conflict.message,
        conflict.text
      )),
    };
  },
};

function collectSources(context) {
  const sources = getInstructionSources(context, {
    includeKinds: ['memory', 'scoped-rule', 'subagent', 'skill'],
  }).filter((source) => !source.local);

  // Make sure the primary file itself is always part of the scan even when
  // the source graph did not pick it up (e.g. non-standard file names).
  const primary = context && context.claudeMd;
  if (primary && typeof primary.content === 'string' && !sources.some((source) => source.relativePath === primary.relativePath)) {
    sources.unshift({
      id: primary.relativePath || 'CLAUDE.md',
      relativePath: primary.relativePath || 'CLAUDE.md',
      kind: 'memory',
      vendor: context.detectedFormat || 'claude',
      content: primary.content,
      lines: primary.lines || primary.content.split('\n'),
      lineCount: primary.lineCount,
    });
  }
  return sources;
}

function extractBacktickSpans(line) {
  const spans = [];
  BACKTICK_SPAN.lastIndex = 0;
  let match;
  while ((match = BACKTICK_SPAN.exec(line)) !== null) {
    spans.push({ text: match[1].trim(), index: match.index });
  }
  return spans;
}

function commandTokens(snippet) {
  return snippet.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

// Normalizes a command snippet to its head: the first two non-flag tokens.
// Returns null for snippets that do not look like commands (paths, file
// names, bare flags) so that prose references never become conflicts.
function commandHead(snippet) {
  const tokens = commandTokens(snippet).filter((token) => !token.startsWith('-'));
  if (tokens.length === 0) return null;
  if (!/^[a-z][a-z0-9_+-]*$/.test(tokens[0])) return null;
  return tokens.slice(0, 2).join(' ');
}

// Returns the package managers a line explicitly bans, either by direct
// negation ("no pip installs") or by exclusively mandating a sibling
// ("Python = uv", "use pnpm, not npm", "only use uv"). Co-mention alone
// never bans anything.
function extractBannedManagers(line) {
  const banned = new Set();

  const negation = line.match(MANAGER_NEGATION);
  if (negation) banned.add(negation[1].toLowerCase());

  const useNot = line.match(MANAGER_USE_NOT);
  if (useNot) banned.add(useNot[1].toLowerCase());

  let mandated = null;
  const assignment = line.match(MANAGER_ASSIGNMENT);
  if (assignment) mandated = assignment[1].toLowerCase();
  const only = line.match(MANAGER_ONLY);
  if (only) mandated = (only[1] || only[2]).toLowerCase();
  if (mandated) {
    const ecosystem = PACKAGE_MANAGER_ECOSYSTEMS.find((managers) => managers.includes(mandated));
    if (ecosystem) {
      for (const manager of ecosystem) {
        if (manager !== mandated) banned.add(manager);
      }
    }
  }

  return Array.from(banned);
}

function sameLocation(a, b) {
  return a.source.relativePath === b.source.relativePath && a.lineNumber === b.lineNumber;
}

// A backticked snippet is a package-manager *choice* only when it is a bare
// manager name or a dependency operation ("pip install foo", "uv add x"), not
// a script runner ("npm test") — those are handled by the command signal and
// would otherwise double-count.
function managerChoice(snippetText) {
  const tokens = snippetText.trim().split(/\s+/).filter(Boolean);
  const manager = tokens[0] && tokens[0].toLowerCase();
  if (!manager || !PACKAGE_MANAGERS.includes(manager)) return null;
  if (tokens.length === 1) return manager;
  return MANAGER_INSTALL_SUBCOMMAND.test(tokens[1]) ? manager : null;
}

// A scoping construct immediately after the prohibited snippet narrows the
// ban to a specific place/branch/condition ("directly to the release branch",
// "on main", "when rebasing"). A trailing rationale ("to fix builds") is not a
// scope and does not narrow the prohibition. Matched narrowly so that only
// genuinely scoped prohibitions are exempted from contradiction reporting.
const SCOPE_QUALIFIER = /^(?:directly\b|only\b|on\s+(?:the\s+)?\w+|in\s+(?:the\s+)?\w+|to\s+the\s+\w+|when\b|unless\b|during\b|except\b|against\b|before\b|after\b|while\b|outside\b|inside\b)/i;

function isQualifiedProhibition(line, afterIndex) {
  const rest = String(line).slice(afterIndex).split(/;|\.\s|(?:,\s+)?\b(?:instead|use)\b/i)[0];
  const trailing = rest.replace(/^[\s`'".,:-]+/, '');
  return SCOPE_QUALIFIER.test(trailing);
}
