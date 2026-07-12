'use strict';

const { parseRepo } = require('./parser');
const { score } = require('./scorer');
const { loadConfig } = require('./config');
const path = require('path');

/**
 * Creates an incremental parser for LSP base-protocol frames.
 *
 * Content-Length is a UTF-8 BYTE count per the LSP spec, so buffering must
 * happen on raw bytes — decoding chunks to a string first makes .length
 * count UTF-16 code units and permanently desyncs the stream on the first
 * multi-byte character. Feed it Buffer (or string) chunks; each complete
 * message body is UTF-8 decoded and passed to onBody.
 */
function createFrameParser(onBody) {
  let buffer = Buffer.alloc(0);

  return function feed(chunk) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
    buffer = buffer.length === 0 ? data : Buffer.concat([buffer, data]);

    while (true) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) break;

      const header = buffer.toString('utf8', 0, headerEnd);
      const contentLengthMatch = header.match(/Content-Length:\s*(\d+)/i);
      if (!contentLengthMatch) {
        buffer = buffer.subarray(headerEnd + 4);
        continue;
      }

      const contentLength = parseInt(contentLengthMatch[1], 10);
      const bodyStart = headerEnd + 4;
      if (buffer.length < bodyStart + contentLength) break;

      const body = buffer.toString('utf8', bodyStart, bodyStart + contentLength);
      buffer = buffer.subarray(bodyStart + contentLength);
      onBody(body);
    }
  };
}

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
  let rootPath = process.cwd();
  let config = {};

  // No setEncoding: framing must operate on raw bytes (see createFrameParser).
  const feed = createFrameParser((body) => {
    try {
      const msg = JSON.parse(body);
      handleMessage(msg);
    } catch (err) {
      // Ignore malformed messages
    }
  });
  process.stdin.on('data', feed);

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

      const primaryPath = context.claudeMd.relativePath;

      for (const result of scorecard.results) {
        if (result.status === 'pass' || result.status === 'error') continue;

        for (const detail of result.details) {
          if (!detail || typeof detail !== 'object' || detail.line == null) continue;
          // Diagnostics are published for the primary file only; findings
          // located in other files must not be pinned to its line numbers.
          if (detail.file && primaryPath && detail.file !== primaryPath) continue;

          const line = detail.line - 1;
          diagnostics.push({
            range: {
              start: { line, character: 0 },
              end: { line, character: 1000 },
            },
            severity: result.severity === 'error' ? 1 : result.severity === 'warning' ? 2 : 3,
            code: result.name,
            source: 'claude-md-lint',
            message: detail.excerpt ? `${detail.message} "${detail.excerpt}"` : detail.message,
          });
        }

        // If no line-specific details, add a file-level diagnostic
        if (result.details.length === 0 || !result.details.some((d) => d && typeof d === 'object' && d.line != null)) {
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

module.exports = { startLSP, createFrameParser };
