'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createFrameParser } = require('../lib/lsp');

function frame(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'utf8');
  return Buffer.concat([header, body]);
}

describe('createFrameParser', () => {
  it('parses a plain ASCII message', () => {
    const bodies = [];
    const feed = createFrameParser((body) => bodies.push(JSON.parse(body)));

    feed(frame({ jsonrpc: '2.0', method: 'initialized', params: {} }));

    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].method, 'initialized');
  });

  it('does not desync on multi-byte UTF-8 bodies (café + emoji), and the next message still parses', () => {
    const bodies = [];
    const feed = createFrameParser((body) => bodies.push(JSON.parse(body)));

    const nonAscii = {
      jsonrpc: '2.0',
      method: 'textDocument/didChange',
      params: { text: 'Visit the café 🚀 for a naïve test' },
    };
    const follower = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} };

    // Send both frames in a single chunk: with UTF-16 char counting the
    // parser would slice into the follower's header and desync forever.
    feed(Buffer.concat([frame(nonAscii), frame(follower)]));

    assert.equal(bodies.length, 2);
    assert.equal(bodies[0].params.text, 'Visit the café 🚀 for a naïve test');
    assert.equal(bodies[1].method, 'initialize');
    assert.equal(bodies[1].id, 1);
  });

  it('handles chunks split mid-header and mid-multi-byte-character', () => {
    const bodies = [];
    const feed = createFrameParser((body) => bodies.push(JSON.parse(body)));

    const msg = { jsonrpc: '2.0', method: 'note', params: { text: 'café 🚀' } };
    const raw = frame(msg);

    // Feed one byte at a time so splits land inside the header, inside the
    // 'é' sequence, and inside the 4-byte emoji sequence.
    for (let i = 0; i < raw.length; i++) {
      feed(raw.subarray(i, i + 1));
    }

    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].params.text, 'café 🚀');
  });

  it('accepts string chunks and still frames by UTF-8 byte count', () => {
    const bodies = [];
    const feed = createFrameParser((body) => bodies.push(JSON.parse(body)));

    const msg = { jsonrpc: '2.0', method: 'note', params: { text: 'déjà vu' } };
    feed(frame(msg).toString('utf8'));
    feed(frame({ jsonrpc: '2.0', method: 'after' }).toString('utf8'));

    assert.equal(bodies.length, 2);
    assert.equal(bodies[0].params.text, 'déjà vu');
    assert.equal(bodies[1].method, 'after');
  });

  it('skips header blocks without Content-Length and recovers', () => {
    const bodies = [];
    const feed = createFrameParser((body) => bodies.push(JSON.parse(body)));

    feed(Buffer.from('X-Garbage: yes\r\n\r\n', 'utf8'));
    feed(frame({ jsonrpc: '2.0', method: 'ok' }));

    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].method, 'ok');
  });
});
