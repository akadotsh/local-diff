import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { contentHash, diffCacheKey, extractPatchIndexShas, fileCacheKey, isValidGitBlobSha } from '../src/shared/cacheKey.js';
import { clampWorkerPoolSize, MAX_WORKER_POOL_SIZE, MIN_WORKER_POOL_SIZE } from '../src/web/workerPoolConfig.js';

test('caps worker pool size between 2 and 4 workers and wires Vite ?worker singleton', async () => {
  assert.equal(clampWorkerPoolSize(undefined), MIN_WORKER_POOL_SIZE);
  assert.equal(clampWorkerPoolSize(0), MIN_WORKER_POOL_SIZE);
  assert.equal(clampWorkerPoolSize(1), MIN_WORKER_POOL_SIZE);
  assert.equal(clampWorkerPoolSize(2), 2);
  assert.equal(clampWorkerPoolSize(3), 3);
  assert.equal(clampWorkerPoolSize(4), 4);
  assert.equal(clampWorkerPoolSize(8), MAX_WORKER_POOL_SIZE);
  assert.equal(clampWorkerPoolSize(16), MAX_WORKER_POOL_SIZE);

  const workerPoolSource = await readFile('src/web/workerPool.tsx', 'utf8');
  assert.match(workerPoolSource, /@pierre\/diffs\/worker\/worker\.js\?worker/);
  assert.match(workerPoolSource, /getOrCreateWorkerPoolSingleton/);
});

test('generates stable Git blob SHA and content-hash cacheKeys for files and diffs', () => {
  assert.equal(isValidGitBlobSha('a72f43d9b002c0f1092c2516fb055ec8e8a562e4'), true);
  assert.equal(isValidGitBlobSha('0000000000000000000000000000000000000000'), false);
  assert.equal(isValidGitBlobSha('0000000'), false);
  assert.equal(isValidGitBlobSha(''), false);

  const shaFileKey = fileCacheKey('src/app.ts', 'const x = 1;\n', 'a72f43d9b002c0f1092c2516fb055ec8e8a562e4');
  assert.equal(shaFileKey, 'file:src/app.ts:sha:a72f43d9b002c0f1092c2516fb055ec8e8a562e4');

  const hashFileKeyA = fileCacheKey('src/app.ts', 'const x = 1;\n', '0000000');
  const hashFileKeyB = fileCacheKey('src/app.ts', 'const x = 1;\n');
  const hashFileKeyChanged = fileCacheKey('src/app.ts', 'const x = 2;\n');
  assert.equal(hashFileKeyA, hashFileKeyB);
  assert.notEqual(hashFileKeyA, hashFileKeyChanged);
  assert.equal(contentHash('hello'), contentHash('hello'));

  const stagedPatch = [
    'diff --git a/src/app.ts b/src/app.ts',
    'index 1111111..2222222 100644',
    '--- a/src/app.ts',
    '+++ b/src/app.ts',
    '@@ -1 +1 @@',
    '-const x = 1;',
    '+const x = 2;',
    '',
  ].join('\n');
  assert.deepEqual(extractPatchIndexShas(stagedPatch), { oldSha: '1111111', newSha: '2222222' });
  assert.equal(
    diffCacheKey({ name: 'src/app.ts', patch: stagedPatch }),
    'diff:src/app.ts:w0:sha:1111111..2222222',
  );

  const workingPatch1 = [
    'diff --git a/src/app.ts b/src/app.ts',
    'index 1111111..0000000 100644',
    '--- a/src/app.ts',
    '+++ b/src/app.ts',
    '@@ -1 +1 @@',
    '-const x = 1;',
    '+const x = 2;',
    '',
  ].join('\n');
  const workingPatch2 = workingPatch1.replace('const x = 2;', 'const x = 3;');
  const wk1 = diffCacheKey({ name: 'src/app.ts', patch: workingPatch1 });
  const wk2 = diffCacheKey({ name: 'src/app.ts', patch: workingPatch2 });
  assert.match(wk1, /^diff:src\/app\.ts:w0:hash:/);
  assert.notEqual(wk1, wk2, 'working tree edits with 0000000 newSha must invalidate by content hash');
});
