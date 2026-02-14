'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { loadConfig, DEFAULT_CONFIG } = require('../lib/config');

function makeTmpDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lint-config-'));
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

describe('loadConfig', () => {
  it('returns defaults when no config file exists', () => {
    const dir = makeTmpDir({});
    const config = loadConfig(dir);
    assert.deepEqual(config.rules, {});
    assert.deepEqual(config.ignore, []);
    assert.ok(config.thresholds.contextBudgetLines);
  });

  it('loads .claude-lint.json', () => {
    const dir = makeTmpDir({
      '.claude-lint.json': JSON.stringify({
        rules: { 'staleness-signals': { enabled: false } },
        ignore: ['tier-separation'],
      }),
    });
    const config = loadConfig(dir);
    assert.equal(config.rules['staleness-signals'].enabled, false);
    assert.deepEqual(config.ignore, ['tier-separation']);
  });

  it('merges thresholds', () => {
    const dir = makeTmpDir({
      '.claude-lint.json': JSON.stringify({
        thresholds: { contextBudgetLines: 200 },
      }),
    });
    const config = loadConfig(dir);
    assert.equal(config.thresholds.contextBudgetLines, 200);
    // Other defaults preserved
    assert.equal(config.thresholds.contextBudgetHardLimit, 200);
  });

  it('handles malformed JSON gracefully', () => {
    const dir = makeTmpDir({ '.claude-lint.json': '{ broken json' });
    const config = loadConfig(dir);
    assert.ok(config._configError);
  });
});
