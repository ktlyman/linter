'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { startWatch } = require('../lib/watch');

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lint-watch-'));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(condition, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await sleep(25);
  }
  assert.fail(`Timed out waiting for: ${label}`);
}

// Simulates a vim/VS Code-style atomic save: write a temp file, then
// rename it over the target, replacing the target's inode.
function atomicSave(filePath, content) {
  const tmpPath = `${filePath}.tmp-save`;
  fs.writeFileSync(tmpPath, content);
  fs.renameSync(tmpPath, filePath);
}

// macOS FSEvents can replay events from just before the watcher armed
// (e.g. the fixture file's creation), so let those flush and take a
// baseline before making assertions about new events.
async function drainStartupEvents(getRuns) {
  let settled = getRuns();
  for (;;) {
    await sleep(400);
    const now = getRuns();
    if (now === settled) return now;
    settled = now;
  }
}

describe('startWatch', () => {
  it('keeps firing after repeated atomic saves (rename-replace)', async () => {
    const dir = makeTmpDir();
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Test\n\n- You MUST test\n');

    let runs = 0;
    const handle = startWatch(dir, () => { runs++; }, { debounceMs: 50 });

    try {
      // startWatch lints once synchronously on startup.
      assert.equal(runs, 1);

      const baseline = await drainStartupEvents(() => runs);

      atomicSave(path.join(dir, 'CLAUDE.md'), '# Test v2\n\n- You MUST test again\n');
      await waitFor(() => runs >= baseline + 1, 10000, 'relint after first atomic save');

      // A per-file watcher would be dead now — its inode was replaced.
      // The directory watcher must still deliver the second save.
      const afterFirst = runs;
      atomicSave(path.join(dir, 'CLAUDE.md'), '# Test v3\n\n- You MUST test a third time\n');
      await waitFor(() => runs >= afterFirst + 1, 10000, 'relint after second atomic save');
    } finally {
      handle.cleanup();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ignores changes to unrelated files in the repo root', async () => {
    const dir = makeTmpDir();
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Test\n');

    let runs = 0;
    const handle = startWatch(dir, () => { runs++; }, { debounceMs: 50 });

    try {
      assert.equal(runs, 1);
      const baseline = await drainStartupEvents(() => runs);

      fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a watched file\n');
      // Wait long enough that a spurious debounced run would have fired.
      await sleep(600);
      assert.equal(runs, baseline);
    } finally {
      handle.cleanup();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('picks up a watched file created after startup', async () => {
    const dir = makeTmpDir();
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Test\n');

    let runs = 0;
    const handle = startWatch(dir, () => { runs++; }, { debounceMs: 50 });

    try {
      assert.equal(runs, 1);
      const baseline = await drainStartupEvents(() => runs);

      // Config file did not exist when the watcher started; the directory
      // watch should still see its creation.
      fs.writeFileSync(path.join(dir, '.claude-lint.json'), '{}\n');
      await waitFor(() => runs >= baseline + 1, 10000, 'relint after config file creation');
    } finally {
      handle.cleanup();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
