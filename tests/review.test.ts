import assert from 'node:assert/strict';
import test from 'node:test';
import { patchFileName, patchLineTotals, reviewBatchMarkdown, reviewMessage, selectionContext } from '../src/shared/review.js';

test('decodes Git filename escapes and UTF-8 octal bytes without changing literal backslashes', () => {
  for (const [quoted, expected] of [
    [String.raw`line\nfeed.ts`, 'line\nfeed.ts'],
    [String.raw`caf\303\251.ts`, 'café.ts'],
    [String.raw`literal\\n.ts`, String.raw`literal\n.ts`],
    [String.raw`bell\a.ts`, 'bell\x07.ts'],
  ]) {
    assert.equal(patchFileName(`diff --git "a/${quoted}" "b/${quoted}"\n`), expected);
  }
});

test('formats selected added and removed patch lines into agent context', () => {
  const patch = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -3,2 +3,2 @@\n keep\n-old\n+new';
  const added = selectionContext(patch, { start: 4, end: 4, side: 'additions' });
  assert.equal(added.code, 'new');
  assert.equal(added.filename, 'src/a.ts');
  assert.equal(selectionContext(patch, { start: 3, end: 4, side: 'additions' }).code, 'keep\nnew');
  const deleted = selectionContext(patch, { start: 4, end: 4, side: 'deletions' });
  assert.equal(deleted.code, 'old');
  assert.match(reviewMessage('/repo', { ...deleted, filename: '/repo/src/a.ts' }, 'Why?'), /File: src\/a\.ts/);
  assert.match(reviewMessage('/repo', added, 'Explain this'), /Question: Explain this/);
});

test('preserves selected source lines that resemble Git file headers and unquotes escaped filenames', () => {
  const patch = 'diff --git "a/dir b/my \\"file\\".ts" "b/dir b/my \\"file\\".ts"\n--- "a/dir b/my \\"file\\".ts"\n+++ "b/dir b/my \\"file\\".ts"\n@@ -1,2 +1,2 @@\n--- old marker\n+++ new marker';
  assert.equal(patchFileName(patch), 'dir b/my "file".ts');
  assert.equal(selectionContext(patch, { start: 1, end: 1, side: 'deletions' }).filename, 'dir b/my "file".ts');
  assert.equal(selectionContext(patch, { start: 1, end: 1, side: 'deletions' }).code, '-- old marker');
  assert.equal(selectionContext(patch, { start: 1, end: 1, side: 'additions' }).code, '++ new marker');
});

test('counts added and deleted lines across hunks without double-counting headers', () => {
  const patch = [
    'diff --git a/a.ts b/a.ts',
    '--- a/a.ts',
    '+++ b/a.ts',
    '@@ -1,3 +1,4 @@',
    ' keep',
    '-old',
    '+new1',
    '+new2',
    ' tail',
    'diff --git a/b.ts b/b.ts',
    '--- /dev/null',
    '+++ b/b.ts',
    '@@ -0,0 +1 @@',
    '+--- looks like header',
    '\\ No newline at end of file',
  ].join('\n');
  assert.deepEqual(patchLineTotals(patch), { added: 3, deleted: 1 });
});

test('exports a structured batch across files while omitting drafts and preserving captured context', () => {
  const context = { filename: 'first.ts', side: 'old' as const, start: 12, end: 14, code: '```' };
  const markdown = reviewBatchMarkdown('/repo', [
    { id: 'first-id', context, body: 'Check this', queued: true },
    { id: 'second-id', context: { ...context, filename: 'second.ts' }, body: 'Also this', queued: true },
    { id: 'draft-id', context, body: 'Still writing', queued: false },
  ]);
  assert.equal(markdown.split('```').length, 3);
  const batch = JSON.parse(markdown.split('```')[1].slice(4));
  assert.equal(batch.repository, '/repo');
  assert.deepEqual(batch.comments.map((note: { id: string }) => note.id), ['first-id', 'second-id']);
  assert.deepEqual(batch.comments[0], { id: 'first-id', ...context, comment: 'Check this' });
  assert.equal(batch.comments[1].filename, 'second.ts');
});
