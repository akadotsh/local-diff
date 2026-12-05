import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { configureTerminal } from '../dist/terminal.js';

test('text-only rendering fails clearly instead of displaying a web view placeholder', () => {
  for (const terminal of ['Apple_Terminal', 'WarpTerminal', undefined]) {
    const env = { TERM_PROGRAM: terminal, PIXEL_RENDERER: 'cells' };
    assert.throws(() => configureTerminal(env), /requires terminal graphics.*text-only.*Kitty or Rex.*Terminal.app/);
    assert.equal(env.TERMINAL_BROWSER_PRESENT, undefined);
  }
});

test('macOS Terminal is rejected before Pixel probes or switches terminal modes', () => {
  assert.throws(() => configureTerminal({ TERM_PROGRAM: 'Apple_Terminal' }), /Terminal.app cannot display/);
});

test('Warp uses full frames even when a cropped presenter was requested', () => {
  for (const presenter of [undefined, 'patched', 'full']) {
    const env = { TERM_PROGRAM: 'WarpTerminal', TERMINAL_BROWSER_PRESENT: presenter, PIXEL_TTY: '/dev/ttys123' };
    configureTerminal(env);
    assert.deepEqual(env, { TERM_PROGRAM: 'WarpTerminal', TERMINAL_BROWSER_PRESENT: 'full', PIXEL_TTY: '/dev/ttys123' });
  }
});

test('other terminals keep their existing presenter and environment', () => {
  for (const terminal of [undefined, 'kitty', 'ghostty', 'rex']) {
    for (const presenter of [undefined, 'patched', 'full']) {
      const env = { TERM_PROGRAM: terminal, TERMINAL_BROWSER_PRESENT: presenter };
      const before = { ...env };
      configureTerminal(env);
      assert.deepEqual(env, before);
    }
  }
});

test('built Pixel entry can be loaded via CommonJS require() like Pixel bootstrap.js', () => {
  const entry = fileURLToPath(new URL('../dist/main.js', import.meta.url));
  const result = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(entry)})`], {
    encoding: 'utf8',
    env: { ...process.env, TERM_PROGRAM: 'Apple_Terminal', PIXEL_RENDERER: '' },
  });
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stderr, /ERR_REQUIRE_ASYNC_MODULE/);
  assert.match(result.stdout, /Terminal\.app cannot display/);
});
