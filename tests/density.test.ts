import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveDensity, resolveDiffStyle } from '../src/web/density.js';
import { THEME_PALETTES, resolvePalette, resolveThemePreference } from '../src/web/palettes.js';

test('theme preference defaults to system while preserving explicit choices', () => {
  for (const unsetOrInvalid of [null, undefined, '', 'auto', 'invalid']) {
    assert.equal(resolveThemePreference(unsetOrInvalid), 'system');
  }
  for (const explicit of ['system', 'light', 'dark'] as const) {
    assert.equal(resolveThemePreference(explicit), explicit);
  }
});

test('automatic density follows the viewport while explicit choices stay fixed', () => {
  for (const preference of [null, 'auto', 'invalid']) {
    assert.equal(resolveDensity(preference, true), 'compact');
    assert.equal(resolveDensity(preference, false), 'comfortable');
  }
  for (const compact of [true, false]) {
    assert.equal(resolveDensity('comfortable', compact), 'comfortable');
    assert.equal(resolveDensity('compact', compact), 'compact');
  }
});

test('automatic diff layout splits on wide viewports and falls back to unified in narrow panes', () => {
  for (const preference of [null, 'auto', 'invalid']) {
    assert.equal(resolveDiffStyle(preference, true), 'split');
    assert.equal(resolveDiffStyle(preference, false), 'unified');
  }
  for (const wide of [true, false]) {
    assert.equal(resolveDiffStyle('split', wide), 'split');
    assert.equal(resolveDiffStyle('unified', wide), 'unified');
  }
});

test('theme palettes fall back to Pierre and pair dark and light syntax themes', () => {
  assert.equal(resolvePalette(null).id, 'pierre');
  assert.equal(resolvePalette('unknown').id, 'pierre');
  for (const palette of THEME_PALETTES) {
    assert.equal(resolvePalette(palette.id), palette);
    assert.ok(palette.darkTheme.length > 0);
    assert.ok(palette.lightTheme.length > 0);
  }
});

test('palette choices have distinct identities and bundled syntax themes', async () => {
  const { bundledThemes } = await import('shiki');
  assert.equal(new Set(THEME_PALETTES.map(palette => palette.id)).size, THEME_PALETTES.length);
  assert.equal(resolvePalette('rose-pine').lightTheme, 'rose-pine-dawn');
  for (const palette of THEME_PALETTES) {
    assert.ok(palette.description);
    for (const theme of [palette.darkTheme, palette.lightTheme]) {
      if (theme.startsWith('pierre-')) continue;
      assert.ok(theme in bundledThemes, `Missing syntax theme: ${theme}`);
    }
  }
});
