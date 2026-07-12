'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { loadConfig, DEFAULT_CONFIG, PRESETS, resolveExtends, applyPreset } = require('../lib/config');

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

  it('applies extends with built-in preset name', () => {
    const dir = makeTmpDir({
      '.claude-lint.json': JSON.stringify({ extends: 'strict' }),
    });
    const config = loadConfig(dir);
    assert.equal(config.thresholds.contextBudgetLines, 120);
    assert.equal(config.rules['context-budget'].maxPoints, 15);
  });

  it('applies extends with relaxed preset', () => {
    const dir = makeTmpDir({
      '.claude-lint.json': JSON.stringify({ extends: 'relaxed' }),
    });
    const config = loadConfig(dir);
    assert.equal(config.thresholds.contextBudgetLines, 250);
    assert.equal(config.rules['staleness-signals'].enabled, false);
  });

  it('applies extends with core preset', () => {
    const dir = makeTmpDir({
      '.claude-lint.json': JSON.stringify({ extends: 'core' }),
    });
    const config = loadConfig(dir);
    assert.equal(config.rules['instruction-signaling'].enabled, false);
    assert.equal(config.rules['security-invariants'].enabled, false);
    assert.equal(config.rules['validation-commands'], undefined);
  });

  it('allows user overrides on top of extends', () => {
    const dir = makeTmpDir({
      '.claude-lint.json': JSON.stringify({
        extends: 'strict',
        thresholds: { contextBudgetLines: 999 },
      }),
    });
    const config = loadConfig(dir);
    // User override wins
    assert.equal(config.thresholds.contextBudgetLines, 999);
    // Preset values still present for non-overridden fields
    assert.equal(config.rules['context-budget'].maxPoints, 15);
  });

  it('supports extends as array', () => {
    const dir = makeTmpDir({
      '.claude-lint.json': JSON.stringify({
        extends: ['recommended', 'strict'],
      }),
    });
    const config = loadConfig(dir);
    // strict overrides recommended
    assert.equal(config.thresholds.contextBudgetLines, 120);
  });

  it('supports extends from a file path', () => {
    const dir = makeTmpDir({
      'base-config.json': JSON.stringify({
        thresholds: { contextBudgetLines: 175 },
        rules: { 'readability': { maxPoints: 20 } },
      }),
      '.claude-lint.json': JSON.stringify({
        extends: './base-config.json',
      }),
    });
    const config = loadConfig(dir);
    assert.equal(config.thresholds.contextBudgetLines, 175);
    assert.equal(config.rules['readability'].maxPoints, 20);
  });

  it('reports error for unknown extends value', () => {
    const dir = makeTmpDir({
      '.claude-lint.json': JSON.stringify({ extends: 'nonexistent-preset' }),
    });
    const config = loadConfig(dir);
    assert.ok(config._configError);
    assert.ok(config._configError.includes('nonexistent-preset'));
  });
});

describe('resolveExtends', () => {
  it('returns preset for known name', () => {
    const result = resolveExtends('strict', '/tmp');
    assert.ok(result);
    assert.equal(result.thresholds.contextBudgetLines, 120);
  });

  it('returns null for unknown name', () => {
    const result = resolveExtends('does-not-exist', '/tmp');
    assert.equal(result, null);
  });
});

describe('applyPreset', () => {
  it('applies a preset on top of an existing config', () => {
    const config = {
      rules: { 'instruction-signaling': { enabled: true } },
      thresholds: {},
      ignore: [],
    };
    const result = applyPreset(config, 'core', '/tmp');
    assert.equal(result.rules['instruction-signaling'].enabled, false);
    assert.equal(result._preset, 'core');
  });

  it('reports unknown presets', () => {
    const result = applyPreset(DEFAULT_CONFIG, 'missing', '/tmp');
    assert.ok(result._configError.includes('missing'));
  });
});

describe('PRESETS', () => {
  it('includes core, recommended, strict, relaxed, and objective', () => {
    assert.ok(PRESETS.core);
    assert.ok(PRESETS.recommended);
    assert.ok(PRESETS.strict);
    assert.ok(PRESETS.relaxed);
    assert.ok(PRESETS.objective);
  });
});
