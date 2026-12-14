import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { parseDiffFromFile } from '@pierre/diffs';
import { parseDiffOptions } from '../src/web/diffEngine.js';

test('computes client-side file diffs with @pierre/patches and jsdiff fallback', () => {
  const oldFile = { name: 'src/math.ts', contents: 'export const a = 1;\nexport const b = 2;\n', cacheKey: 'old-sha' };
  const newFile = { name: 'src/math.ts', contents: 'export const a = 1;\nexport const b = 3;\n', cacheKey: 'new-sha' };

  const wasmDiff = parseDiffFromFile(oldFile, newFile, parseDiffOptions);
  const jsDiff = parseDiffFromFile(oldFile, newFile, { preferredDiffLib: 'jsdiff' });

  assert.equal(wasmDiff.name, 'src/math.ts');
  assert.equal(wasmDiff.hunks.length, 1);
  assert.deepEqual(wasmDiff.additionLines, jsDiff.additionLines);
  assert.deepEqual(wasmDiff.deletionLines, jsDiff.deletionLines);
  assert.ok(wasmDiff.cacheKey, 'preserves derived cacheKey from oldFile and newFile');
});

test('falls back to JavaScript when WebAssembly is unavailable', () => {
  // Pierre caches the first engine probe for the lifetime of the process.
  const result = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { parseDiffFromFile } from '@pierre/diffs';
    globalThis.WebAssembly = undefined;
    const diff = parseDiffFromFile({ name: 'a', contents: 'old' }, { name: 'a', contents: 'new' }, ${JSON.stringify(parseDiffOptions)});
    console.log(diff.additionLines.join(''));
  `], { encoding: 'utf8', stdio: 'pipe' });
  assert.equal(result.trim(), 'new');
});
