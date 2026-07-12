'use strict';

const fs = require('fs');
const path = require('path');

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'reports',
  'coverage',
  'dist',
  'build',
  '.next',
  '.turbo',
]);

const ROOT_MEMORY_FILES = [
  { relativePath: 'AGENTS.md', vendor: 'universal', format: 'agents' },
  { relativePath: 'CLAUDE.md', vendor: 'claude', format: 'claude' },
  { relativePath: 'GEMINI.md', vendor: 'gemini', format: 'gemini' },
  { relativePath: '.cursorrules', vendor: 'cursor', format: 'cursorrules' },
  { relativePath: '.windsurfrules', vendor: 'windsurf', format: 'windsurf' },
  { relativePath: path.join('.github', 'copilot-instructions.md'), vendor: 'copilot', format: 'copilot' },
];

const JSON_CONFIG_FILES = [
  { relativePath: path.join('.claude', 'settings.json'), kind: 'hook-config', vendor: 'claude', format: 'claude-settings' },
  { relativePath: path.join('.claude', 'settings.local.json'), kind: 'hook-config', vendor: 'claude', format: 'claude-settings-local', local: true },
  { relativePath: '.mcp.json', kind: 'mcp-manifest', vendor: 'mcp', format: 'mcp' },
  { relativePath: 'mcp.json', kind: 'mcp-manifest', vendor: 'mcp', format: 'mcp' },
  { relativePath: path.join('.cursor', 'mcp.json'), kind: 'mcp-manifest', vendor: 'cursor', format: 'cursor-mcp' },
];

function buildSourceGraph(repoPath, options = {}) {
  const root = path.resolve(repoPath);
  const maxDepth = options.maxDepth || 8;
  const sourceMap = new Map();

  for (const def of ROOT_MEMORY_FILES) {
    addTextSource(sourceMap, root, def.relativePath, {
      kind: 'memory',
      vendor: def.vendor,
      format: def.format,
      scope: { type: 'repo', pathPrefix: '' },
    });
  }

  addNestedMemorySources(sourceMap, root, maxDepth);
  addDirectoryTextSources(sourceMap, root, path.join('.claude', 'rules'), {
    kind: 'scoped-rule',
    vendor: 'claude',
    format: 'claude-rule',
  });
  addDirectoryTextSources(sourceMap, root, path.join('.claude', 'agents'), {
    kind: 'subagent',
    vendor: 'claude',
    format: 'claude-agent',
  });
  addClaudeSkills(sourceMap, root);
  addDirectoryTextSources(sourceMap, root, path.join('.github', 'instructions'), {
    kind: 'scoped-rule',
    vendor: 'copilot',
    format: 'copilot-instructions',
    filter: (relativePath) => relativePath.endsWith('.instructions.md'),
  });
  addDirectoryTextSources(sourceMap, root, path.join('.cursor', 'rules'), {
    kind: 'scoped-rule',
    vendor: 'cursor',
    format: 'cursor-rule',
    filter: (relativePath) => relativePath.endsWith('.md') || relativePath.endsWith('.mdc'),
  });

  for (const def of JSON_CONFIG_FILES) {
    addJsonSource(sourceMap, root, def.relativePath, def);
  }

  const sources = Array.from(sourceMap.values()).sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return {
    repoPath: root,
    sources,
    skills: collectSkills(sources),
    mcpServers: collectMcpServers(sources),
    hookConfigs: sources.filter((source) => source.kind === 'hook-config'),
    summary: summarizeSources(sources),
  };
}

function addNestedMemorySources(sourceMap, root, maxDepth) {
  walk(root, root, maxDepth, (filePath, relativePath) => {
    const base = path.basename(filePath);
    if (base !== 'AGENTS.md' && base !== 'CLAUDE.md') return;
    if (path.dirname(relativePath) === '.') return;

    const vendor = base === 'AGENTS.md' ? 'universal' : 'claude';
    const format = base === 'AGENTS.md' ? 'agents' : 'claude';
    addTextSource(sourceMap, root, relativePath, {
      kind: 'memory',
      vendor,
      format,
      scope: { type: 'directory', pathPrefix: normalizePath(path.dirname(relativePath)) },
    });
  });
}

function addDirectoryTextSources(sourceMap, root, relativeDir, defaults) {
  const dirPath = path.join(root, relativeDir);
  if (!isDirectory(dirPath)) return;

  walk(dirPath, root, 8, (filePath, relativePath) => {
    if (defaults.filter && !defaults.filter(relativePath)) return;
    if (!isTextInstructionFile(relativePath)) return;
    const source = addTextSource(sourceMap, root, relativePath, defaults);
    if (source && source.frontmatter) {
      source.scope = scopeFromFrontmatter(source.frontmatter, source.scope);
    }
  });
}

function addClaudeSkills(sourceMap, root) {
  const skillsDir = path.join(root, '.claude', 'skills');
  if (!isDirectory(skillsDir)) return;

  walk(skillsDir, root, 8, (filePath, relativePath) => {
    if (path.basename(filePath) !== 'SKILL.md') return;
    const source = addTextSource(sourceMap, root, relativePath, {
      kind: 'skill',
      vendor: 'claude',
      format: 'claude-skill',
      scope: { type: 'skill', pathPrefix: normalizePath(path.dirname(relativePath)) },
    });
    if (source && source.frontmatter) {
      source.scope = scopeFromFrontmatter(source.frontmatter, source.scope);
    }
  });
}

function addTextSource(sourceMap, root, relativePath, defaults) {
  const filePath = path.join(root, relativePath);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return null;

  const normalizedRelative = normalizePath(relativePath);
  if (sourceMap.has(normalizedRelative)) return sourceMap.get(normalizedRelative);

  const content = fs.readFileSync(filePath, 'utf8');
  const parsed = parseMarkdownSource(content);
  const source = {
    id: normalizedRelative,
    path: filePath,
    relativePath: normalizedRelative,
    kind: defaults.kind,
    vendor: defaults.vendor,
    format: defaults.format,
    scope: defaults.scope || { type: 'repo', pathPrefix: '' },
    content,
    body: parsed.body,
    lines: content.split('\n'),
    lineCount: content.split('\n').length,
    frontmatter: parsed.frontmatter,
    parseError: parsed.parseError || null,
  };

  sourceMap.set(normalizedRelative, source);
  return source;
}

function addJsonSource(sourceMap, root, relativePath, defaults) {
  const filePath = path.join(root, relativePath);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return null;

  const normalizedRelative = normalizePath(relativePath);
  if (sourceMap.has(normalizedRelative)) return sourceMap.get(normalizedRelative);

  const content = fs.readFileSync(filePath, 'utf8');
  const source = {
    id: normalizedRelative,
    path: filePath,
    relativePath: normalizedRelative,
    kind: defaults.kind,
    vendor: defaults.vendor,
    format: defaults.format,
    scope: defaults.local ? { type: 'local', pathPrefix: '' } : { type: 'repo', pathPrefix: '' },
    content,
    body: content,
    lines: content.split('\n'),
    lineCount: content.split('\n').length,
    frontmatter: null,
    json: null,
    parseError: null,
    local: Boolean(defaults.local),
  };

  try {
    source.json = JSON.parse(content);
  } catch (err) {
    source.parseError = err.message;
  }

  sourceMap.set(normalizedRelative, source);
  return source;
}

function parseMarkdownSource(content) {
  const result = { frontmatter: null, body: content, parseError: null };
  const lines = content.split(/\r?\n/);
  if (lines[0] !== '---') return result;

  const endIndex = lines.findIndex((line, index) => index > 0 && line === '---');
  if (endIndex === -1) {
    result.parseError = 'Unclosed frontmatter block';
    return result;
  }

  const frontmatterLines = lines.slice(1, endIndex);
  result.body = lines.slice(endIndex + 1).join('\n').trim();
  result.frontmatter = parseSimpleYaml(frontmatterLines);
  return result;
}

function parseSimpleYaml(lines) {
  const out = {};
  let currentKey = null;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\t/g, '  ');
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const listMatch = line.match(/^\s*-\s+(.+)$/);
    if (listMatch && currentKey) {
      if (!Array.isArray(out[currentKey])) out[currentKey] = out[currentKey] ? [out[currentKey]] : [];
      out[currentKey].push(parseYamlScalar(listMatch[1].trim()));
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    currentKey = line.slice(0, colonIdx).trim();
    const value = line.slice(colonIdx + 1).trim();
    out[currentKey] = value ? parseYamlScalar(value) : [];
  }

  return out;
}

function parseYamlScalar(value) {
  const trimmed = value.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((item) => parseYamlScalar(item.trim()));
  }
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  return trimmed;
}

function scopeFromFrontmatter(frontmatter, fallback) {
  const field = frontmatter.paths || frontmatter.globs || frontmatter.applyTo || frontmatter.alwaysApply;
  if (!field) return fallback || { type: 'repo', pathPrefix: '' };
  return {
    type: 'frontmatter',
    globs: normalizeList(field).map(String),
    pathPrefix: fallback && fallback.pathPrefix ? fallback.pathPrefix : '',
  };
}

function collectSkills(sources) {
  const skills = [];
  for (const source of sources) {
    if (source.kind !== 'skill') continue;
    const name = source.frontmatter && source.frontmatter.name
      ? String(source.frontmatter.name)
      : path.basename(path.dirname(source.relativePath));
    skills.push({
      name,
      relativePath: source.relativePath,
      description: source.frontmatter && source.frontmatter.description ? String(source.frontmatter.description) : '',
    });
  }
  return skills;
}

function collectMcpServers(sources) {
  const servers = [];
  for (const source of sources) {
    if (source.kind !== 'mcp-manifest' || !source.json || typeof source.json !== 'object') continue;
    const containers = [source.json.mcpServers, source.json.servers, source.json.tools];
    for (const container of containers) {
      if (!container || typeof container !== 'object') continue;
      if (Array.isArray(container)) {
        for (const entry of container) {
          if (entry && entry.name) servers.push({ name: String(entry.name), relativePath: source.relativePath });
        }
      } else {
        for (const name of Object.keys(container)) {
          servers.push({ name, relativePath: source.relativePath });
        }
      }
    }
  }
  return servers;
}

function summarizeSources(sources) {
  const byKind = {};
  const byVendor = {};
  for (const source of sources) {
    byKind[source.kind] = (byKind[source.kind] || 0) + 1;
    byVendor[source.vendor] = (byVendor[source.vendor] || 0) + 1;
  }
  return { total: sources.length, byKind, byVendor };
}

function walk(startPath, root, maxDepth, onFile, currentDepth = 0) {
  if (currentDepth > maxDepth || !isDirectory(startPath)) return;
  let entries;
  try {
    entries = fs.readdirSync(startPath, { withFileTypes: true });
  } catch (err) {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(startPath, entry.name);
    const relativePath = path.relative(root, fullPath);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(fullPath, root, maxDepth, onFile, currentDepth + 1);
    } else if (entry.isFile()) {
      onFile(fullPath, normalizePath(relativePath));
    }
  }
}

function isTextInstructionFile(relativePath) {
  return relativePath.endsWith('.md') || relativePath.endsWith('.mdc') ||
    path.basename(relativePath) === '.cursorrules' ||
    path.basename(relativePath) === '.windsurfrules';
}

function isDirectory(filePath) {
  return fs.existsSync(filePath) && fs.statSync(filePath).isDirectory();
}

function normalizePath(value) {
  return String(value).replace(/\\/g, '/');
}

function normalizeList(value) {
  if (Array.isArray(value)) return value;
  if (value === true || value === false) return [String(value)];
  return String(value).split(',').map((item) => item.trim()).filter(Boolean);
}

module.exports = {
  buildSourceGraph,
  parseMarkdownSource,
  parseSimpleYaml,
};
