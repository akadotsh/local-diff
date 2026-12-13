import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parsePatchWithCacheKey } from '../src/web/parsePatch.js';

test('parses patches into FileDiffMetadata with worker cacheKey attached', () => {
  const lines = Array.from({ length: 2500 }, (_, i) => `+export const item${i} = ${i};`).join('\n');
  const patch = [
    'diff --git a/src/large.ts b/src/large.ts',
    'new file mode 100644',
    'index 0000000..abcdef1',
    '--- /dev/null',
    '+++ b/src/large.ts',
    '@@ -0,0 +1,2500 @@',
    lines,
    '',
  ].join('\n');

  const parsed = parsePatchWithCacheKey(patch, 'diff:src/large.ts:sha:new..abcdef1');
  assert.equal(parsed.name, 'src/large.ts');
  assert.equal(parsed.type, 'new');
  assert.equal(parsed.cacheKey, 'diff:src/large.ts:sha:new..abcdef1');
  assert.equal(parsed.unifiedLineCount, 2500);
});

test('replaces standard File and PatchDiff renderers with VirtualizedFile and VirtualizedFileDiff', async () => {
  const [mainSource, explorerSource, virtualizedSource] = await Promise.all([
    readFile('src/web/main.tsx', 'utf8'),
    readFile('src/web/Explorer.tsx', 'utf8'),
    readFile('src/web/VirtualizedDiffs.tsx', 'utf8'),
  ]);
  assert.doesNotMatch(mainSource, /\bPatchDiff\b/);
  assert.match(mainSource, /\bVirtualizedFileDiff\b/);
  assert.doesNotMatch(explorerSource, /<File\b/);
  assert.match(explorerSource, /<VirtualizedFile\b/);
  assert.match(virtualizedSource, /new PierreDiffs\.VirtualizedFile\b/);
  assert.match(virtualizedSource, /new PierreDiffs\.VirtualizedFileDiff\b/);
});
