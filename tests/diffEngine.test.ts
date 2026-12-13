import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canInstantiateWasm,
  computeClientFileDiff,
  getClientParseDiffOptions,
  resolvePreferredDiffLib,
} from '../src/web/diffEngine.js';

test('selects @pierre/patches when WASM is available and falls back to jsdiff when unavailable', () => {
  assert.equal(canInstantiateWasm(), true);
  assert.equal(resolvePreferredDiffLib(true), '@pierre/patches');
  assert.equal(resolvePreferredDiffLib(), '@pierre/patches');
  assert.equal(getClientParseDiffOptions().preferredDiffLib, '@pierre/patches');

  assert.equal(canInstantiateWasm(undefined), false);
  const blockedWasm = {
    Module() {
      throw new Error('CompileError: WebAssembly.Module(): Wasm code generation disallowed by embedder');
    },
    Instance() {},
  } as unknown as typeof WebAssembly;
  assert.equal(canInstantiateWasm(blockedWasm), false);
  assert.equal(resolvePreferredDiffLib(false), 'jsdiff');
});

test('computes client-side file diffs with @pierre/patches and jsdiff fallback', () => {
  const oldFile = { name: 'src/math.ts', contents: 'export const a = 1;\nexport const b = 2;\n', cacheKey: 'old-sha' };
  const newFile = { name: 'src/math.ts', contents: 'export const a = 1;\nexport const b = 3;\n', cacheKey: 'new-sha' };

  const wasmDiff = computeClientFileDiff(oldFile, newFile, { preferredDiffLib: '@pierre/patches' });
  const jsDiff = computeClientFileDiff(oldFile, newFile, { preferredDiffLib: 'jsdiff' });

  assert.equal(wasmDiff.name, 'src/math.ts');
  assert.equal(wasmDiff.hunks.length, 1);
  assert.deepEqual(wasmDiff.additionLines, jsDiff.additionLines);
  assert.deepEqual(wasmDiff.deletionLines, jsDiff.deletionLines);
  assert.ok(wasmDiff.cacheKey, 'preserves derived cacheKey from oldFile and newFile');
});
