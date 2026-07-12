'use strict';

const { fencedLineMask, detail } = require('../rule-utils');

const MAX_POINTS = 5;

// A file this small cannot be judged for vagueness without high false-positive
// risk — a handful of soft bullets in a tiny file is not a pattern worth
// flagging. Only score below full once there is a real body of instructions.
const MIN_SUBSTANTIVE_BULLETS = 6;

// Below this length a bullet is treated as a fragment/heading-like note, not a
// substantive instruction ("See below.", "TBD").
const MIN_BULLET_LENGTH = 12;

// Once vagueness exceeds this fraction of substantive bullets we start docking.
const VAGUE_FRACTION_FLOOR = 0.15;

// Matches a bullet line: -, *, +, or a numbered marker (1. / 1)).
const BULLET_LINE = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/;

// Concrete signals. Any one of these makes a bullet actionable and therefore
// NEVER vague, even when it also uses a soft word ("You MUST keep `index.js`
// under 150 lines" is concrete via backtick, number, AND signal word). The
// concrete gate is the primary false-positive defense for this rule.
const BACKTICK = /`[^`]+`/;
const NUMBER = /\d/;
// ALL-CAPS signal words (case-sensitive — lowercase "always" is prose, not a
// deliberate normative signal).
const CAPS_SIGNAL = /\b(?:MUST|SHOULD|SHALL|NEVER|ALWAYS|REQUIRED|DO NOT|MUST NOT|SHOULD NOT)\b/;
// A path separator between word chars ("lib/rules"), or a known file extension.
// "and/or" trips this too, but treating such a bullet as concrete only
// under-flags — the conservative direction for an accusatory rule.
const PATH_LIKE = /[\w.-]+\/[\w./*-]+/;
const FILE_EXT = /\.(?:js|jsx|ts|tsx|mjs|cjs|py|md|json|ya?ml|sh|bash|zsh|go|rs|java|rb|txt|toml|lock|cfg|ini|env|html|css|scss|xml|sql|c|cpp|h|hpp|php|rof)\b/i;
// Concrete tool/command names — a specific executable is an actionable anchor.
// NOTE: bare "make" and "go" are deliberately absent — they match the English
// verbs ("Make sure to...", "Go over the diff...") far more often than the
// tools, and real invocations are almost always backticked or path-anchored
// anyway (see lib/rules/validation-commands.js matchMakeInvocation for the
// invocation-form precedent).
const COMMAND = /\b(?:git|npm|npx|yarn|pnpm|node|deno|bun|docker|docker-compose|cmake|bash|zsh|python3?|pip|uv|pytest|jest|mocha|eslint|prettier|tsc|cargo|rustc|gofmt|curl|wget|grep|rg|sed|awk|jq|kubectl|helm|terraform|brew|ssh|scp|rsync|forge)\b/i;

// Curated vacuousness lexicon. Each entry targets the platitude sense of the
// word/phrase; the concrete gate above excuses any bullet that also carries a
// real anchor, so these can stay broad without over-firing.
const VAGUE_TERMS = [
  /\bclean\s+code\b/i,
  /\bbest\s+practices?\b/i,
  /\bproperly\b/i,
  /\bappropriately\b/i,
  /\bas\s+needed\b/i,
  // "when possible" is excluded: it routinely qualifies concrete techniques
  // ("Use streaming parsers when possible") rather than signaling vagueness.
  /\bwhen\s+(?:appropriate|necessary)\b/i,
  /\bmake\s+sure\s+to\b/i,
  /\btry\s+to\b/i,
  /\bgood\s+(?:naming|names?|code|coding|practices?|style|hygiene|design|habits?|structure)\b/i,
  /\bkeep\s+(?:it|things|the\s+code|stuff)\s+simple\b/i,
  /\bas\s+simple\s+as\s+possible\b/i,
  /\bsensib(?:le|ly)\b/i,
  /\breasonabl[ey]\b/i,
  // "readable" is excluded: \b treats "-" as a boundary, so it fired on
  // machine-readable/human-readable and "readable by screen readers"; genuine
  // platitudes carry other lexicon terms ("clean", "maintainable", ...).
  /\bmaintainable\b/i,
  /\brobust(?:ly|ness)?\b/i,
  /\bcarefull?y?\b/i,
];

function hasConcreteSignal(text) {
  return (
    BACKTICK.test(text) ||
    NUMBER.test(text) ||
    CAPS_SIGNAL.test(text) ||
    PATH_LIKE.test(text) ||
    FILE_EXT.test(text) ||
    COMMAND.test(text)
  );
}

function isVague(text) {
  if (hasConcreteSignal(text)) return false;
  return VAGUE_TERMS.some((re) => re.test(text));
}

module.exports = {
  name: 'actionability',
  description: 'Instruction bullets should be concrete and actionable, not vague platitudes',
  severity: 'info',
  category: 'guidance',
  maxPoints: MAX_POINTS,

  check(context) {
    if (!context.claudeMd) {
      return {
        passed: false,
        score: 0,
        message: 'No agent instruction file found',
        details: [],
      };
    }

    const lines = context.claudeMd.lines || context.claudeMd.content.split('\n');
    const masked = fencedLineMask(lines);

    let substantive = 0;
    const vague = [];

    for (let i = 0; i < lines.length; i++) {
      if (masked[i]) continue;
      const match = lines[i].match(BULLET_LINE);
      if (!match) continue;

      const text = match[1].trim();
      // Skip very short fragments — too little content to judge.
      if (text.length < MIN_BULLET_LENGTH) continue;
      if (text.split(/\s+/).length < 3) continue;

      substantive++;
      if (isVague(text)) {
        vague.push({ lineNumber: i + 1, text });
      }
    }

    const fraction = substantive > 0 ? vague.length / substantive : 0;

    // Full marks for small files, near-zero vagueness, or a single soft bullet.
    if (
      substantive < MIN_SUBSTANTIVE_BULLETS ||
      vague.length < 2 ||
      fraction <= VAGUE_FRACTION_FLOOR
    ) {
      return {
        passed: true,
        score: MAX_POINTS,
        message: substantive === 0
          ? 'No substantive instruction bullets to evaluate'
          : `Instructions are concrete (${vague.length}/${substantive} vague)`,
        details: [detail(
          null,
          null,
          `Scanned ${substantive} instruction bullet(s) for vague, non-actionable phrasing`
        )],
      };
    }

    // Dock proportionally to how far past the floor the vague fraction runs.
    const over = Math.min(1, (fraction - VAGUE_FRACTION_FLOOR) / (1 - VAGUE_FRACTION_FLOOR));
    const score = Math.max(0, Math.round(MAX_POINTS * (1 - over)));

    return {
      passed: score === MAX_POINTS,
      score,
      message: `${vague.length}/${substantive} instruction bullets are vague (${Math.round(fraction * 100)}%)`,
      details: vague.map((v) => detail(
        context.claudeMd,
        v.lineNumber,
        'Vague instruction — name a file, command, or observable behavior',
        v.text
      )),
    };
  },
};
