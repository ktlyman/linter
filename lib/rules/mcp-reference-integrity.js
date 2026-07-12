'use strict';

const { getInstructionSources, detail, uniqueBy } = require('../rule-utils');

const MAX_POINTS = 5;

const MCP_REFERENCE_PATTERNS = [
  /\bMCP\s+(?:server|tool)\s+`([^`]+)`/ig,
  // No \b before the backtick: a backtick is a non-word character, so a word
  // boundary there can never match after whitespace.
  /`([^`]+)`\s+MCP\s+(?:server|tool)/ig,
  /\buse\s+the\s+`([^`]+)`\s+(?:MCP\s+)?(?:server|tool)/ig,
];

// Well-known built-in agent tools; "Use the `Read` tool" is not an MCP
// reference unless the text says MCP explicitly.
const BUILTIN_TOOL_NAMES = new Set([
  'read', 'write', 'edit', 'multiedit', 'notebookedit', 'notebookread',
  'bash', 'grep', 'glob', 'ls', 'task', 'todoread', 'todowrite',
  'webfetch', 'websearch', 'agent', 'computer',
]);

module.exports = {
  name: 'mcp-reference-integrity',
  description: 'Verify referenced MCP servers or tools resolve to discovered MCP manifests',
  severity: 'warning',
  category: 'correctness',
  maxPoints: MAX_POINTS,

  check(context) {
    const serverNames = new Set(
      context && context.sourceGraph && Array.isArray(context.sourceGraph.mcpServers)
        ? context.sourceGraph.mcpServers.map((server) => server.name)
        : []
    );
    const manifestCount = context && context.sourceGraph
      ? context.sourceGraph.sources.filter((source) => source.kind === 'mcp-manifest').length
      : 0;

    const refs = [];
    for (const source of getInstructionSources(context)) {
      const lines = source.lines || source.content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        for (const pattern of MCP_REFERENCE_PATTERNS) {
          pattern.lastIndex = 0;
          let match;
          while ((match = pattern.exec(lines[i])) !== null) {
            const explicitMcp = /\bMCP\b/i.test(match[0]);
            if (!explicitMcp && BUILTIN_TOOL_NAMES.has(match[1].toLowerCase())) continue;
            refs.push({ source, lineNumber: i + 1, name: match[1], line: lines[i] });
          }
        }
      }
    }

    const uniqueRefs = uniqueBy(refs, (ref) => `${ref.source.relativePath}:${ref.lineNumber}:${ref.name}`);
    if (uniqueRefs.length === 0) {
      return {
        passed: true,
        score: MAX_POINTS,
        message: 'No MCP references found to validate',
        details: manifestCount > 0
          ? [detail(null, null, `Discovered ${manifestCount} MCP manifest file(s), but no prose references to validate`)]
          : [detail(null, null, 'No MCP manifests or concrete MCP references found')],
      };
    }

    const unresolved = uniqueRefs.filter((ref) => !serverNames.has(ref.name));
    if (unresolved.length === 0) {
      return {
        passed: true,
        score: MAX_POINTS,
        message: `All ${uniqueRefs.length} MCP reference(s) resolve`,
        details: uniqueRefs.map((ref) => detail(ref.source, ref.lineNumber, `MCP reference resolves: ${ref.name}`, ref.line)),
      };
    }

    return {
      passed: false,
      score: Math.max(0, MAX_POINTS - unresolved.length),
      message: `Found ${unresolved.length} unresolved MCP reference(s)`,
      details: unresolved.map((ref) => detail(
        ref.source,
        ref.lineNumber,
        serverNames.size === 0
          ? `MCP reference has no discovered manifest: ${ref.name}`
          : `MCP reference not declared in discovered manifests: ${ref.name}`,
        ref.line
      )),
    };
  },
};
