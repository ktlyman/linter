'use strict';

const { parseRepo } = require('./parser');
const { score } = require('./scorer');
const { loadConfig } = require('./config');
const path = require('path');

/**
 * Minimal Language Server Protocol (LSP) implementation for claude-md-lint.
 * Communicates over stdin/stdout using JSON-RPC 2.0.
 *
 * Supports:
 * - textDocument/publishDiagnostics (on open/save/change)
 * - initialize/initialized handshake
 * - textDocument/didOpen, didChange, didSave
 */
function startLSP() {
  let buffer = '';
  let rootPath = process.cwd();
  let config = {};

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    while (true) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) break;

      const header = buffer.substring(0, headerEnd);
      const contentLengthMatch = header.match(/Content-Length:\s*(\d+)/i);
      if (!contentLengthMatch) {
        buffer = buffer.substring(headerEnd + 4);
        continue;
      }

      const contentLength = parseInt(contentLengthMatch[1], 10);
      const bodyStart = headerEnd + 4;
      if (buffer.length < bodyStart + contentLength) break;

      const body = buffer.substring(bodyStart, bodyStart + contentLength);
      buffer = buffer.substring(bodyStart + contentLength);

      try {
        const msg = JSON.parse(body);
        handleMessage(msg);
      } catch (err) {
        // Ignore malformed messages
      }
    }
  });

  function send(msg) {
    const body = JSON.stringify(msg);
    const header = `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n`;
    process.stdout.write(header + body);
  }

  function respond(id, result) {
    send({ jsonrpc: '2.0', id, result });
  }

  function notify(method, params) {
    send({ jsonrpc: '2.0', method, params });
  }

  function handleMessage(msg) {
    switch (msg.method) {
      case 'initialize':
        rootPath = msg.params.rootUri
          ? msg.params.rootUri.replace(/^file:\/\//, '')
          : msg.params.rootPath || process.cwd();
        config = loadConfig(rootPath);
        respond(msg.id, {
          capabilities: {
            textDocumentSync: {
              openClose: true,
              change: 1, // Full content sync
              save: { includeText: true },
            },
          },
        });
        break;

      case 'initialized':
        // Server is ready, lint the workspace
        lintAndPublish(rootPath);
        break;

      case 'textDocument/didOpen':
      case 'textDocument/didSave':
      case 'textDocument/didChange':
        lintAndPublish(rootPath);
        break;

      case 'shutdown':
        respond(msg.id, null);
        break;

      case 'exit':
        process.exit(0);
        break;
    }
  }

  function lintAndPublish(repoPath) {
    try {
      const context = parseRepo(repoPath);
      if (!context.claudeMd) return;

      const scorecard = score(context, { config });
      const diagnostics = [];

      for (const result of scorecard.results) {
        if (result.status === 'pass') continue;

        for (const detail of result.details) {
          const lineMatch = detail.match(/\[(?:line\s+)?(\d+)\]/);
          const line = lineMatch ? parseInt(lineMatch[1], 10) - 1 : 0;

          diagnostics.push({
            range: {
              start: { line, character: 0 },
              end: { line, character: 1000 },
            },
            severity: result.severity === 'error' ? 1 : result.severity === 'warning' ? 2 : 3,
            code: result.name,
            source: 'claude-md-lint',
            message: detail.replace(/\[(?:line\s+)?\d+\]\s*/, ''),
          });
        }

        // If no line-specific details, add a file-level diagnostic
        if (result.details.length === 0 || !result.details.some((d) => d.match(/\[(?:line\s+)?\d+\]/))) {
          diagnostics.push({
            range: {
              start: { line: 0, character: 0 },
              end: { line: 0, character: 1000 },
            },
            severity: result.severity === 'error' ? 1 : result.severity === 'warning' ? 2 : 3,
            code: result.name,
            source: 'claude-md-lint',
            message: `${result.name}: ${result.message} (${result.score}/${result.maxPoints})`,
          });
        }
      }

      const claudeUri = `file://${context.claudeMd.path}`;
      notify('textDocument/publishDiagnostics', {
        uri: claudeUri,
        diagnostics,
      });
    } catch (err) {
      // Silently fail — don't crash the LSP server
    }
  }
}

module.exports = { startLSP };
