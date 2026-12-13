import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTO_COLLAPSE_BYTE_THRESHOLD,
  AUTO_COLLAPSE_LINE_THRESHOLD,
  detectAutoCollapse,
  hasMinifiedPatchLines,
  isLockfilePath,
  isMinifiedBundlePath,
} from '../src/shared/autoCollapse.js';

test('detects lockfiles across package ecosystems', () => {
  for (const lockfile of [
    'package-lock.json',
    'apps/web/pnpm-lock.yaml',
    'yarn.lock',
    'bun.lock',
    'Cargo.lock',
    'poetry.lock',
    'go.sum',
  ]) {
    assert.equal(isLockfilePath(lockfile), true, lockfile);
    assert.deepEqual(detectAutoCollapse({ fileName: lockfile, added: 5, deleted: 2 }), {
      kind: 'lockfile',
      label: 'Lockfile',
    });
  }
  assert.equal(isLockfilePath('src/lockfile.ts'), false);
  assert.equal(isLockfilePath('package.json'), false);
});

test('detects minified bundles by filename and long single-line patch content', () => {
  for (const minified of [
    'dist/app.min.js',
    'public/styles.min.css',
    'dist/vendor.bundle.js',
    'dist/main.js.map',
  ]) {
    assert.equal(isMinifiedBundlePath(minified), true, minified);
    assert.deepEqual(detectAutoCollapse({ fileName: minified, added: 1, deleted: 1 }), {
      kind: 'minified',
      label: 'Minified bundle',
    });
  }

  const minifiedPatch = [
    'diff --git a/assets/vendor-abc.js b/assets/vendor-abc.js',
    '--- a/assets/vendor-abc.js',
    '+++ b/assets/vendor-abc.js',
    '@@ -1 +1 @@',
    `+${'var a=1;'.repeat(200)}`,
    '',
  ].join('\n');
  assert.equal(hasMinifiedPatchLines('assets/vendor-abc.js', minifiedPatch), true);
  assert.deepEqual(detectAutoCollapse({ fileName: 'assets/vendor-abc.js', patch: minifiedPatch }), {
    kind: 'minified',
    label: 'Minified bundle',
  });
});

test('auto-collapses diffs exceeding 400 changed lines or 20 KB while keeping regular diffs open', () => {
  assert.equal(
    detectAutoCollapse({
      fileName: 'src/feature.ts',
      added: 200,
      deleted: 200,
      patchBytes: AUTO_COLLAPSE_BYTE_THRESHOLD,
    }),
    null,
  );

  const byLines = detectAutoCollapse({
    fileName: 'src/large-refactor.ts',
    added: 300,
    deleted: AUTO_COLLAPSE_LINE_THRESHOLD - 300 + 1,
  });
  assert.equal(byLines?.kind, 'large-lines');
  assert.match(byLines?.label || '', /401 lines/);

  const byBytes = detectAutoCollapse({
    fileName: 'src/fixture.json',
    added: 80,
    deleted: 10,
    patchBytes: AUTO_COLLAPSE_BYTE_THRESHOLD + 512,
  });
  assert.equal(byBytes?.kind, 'large-bytes');
  assert.match(byBytes?.label || '', /20\.5 KB/);
});
