import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createApp, getDiffSummary, getDiffTreeSummary, getFilePatch } from '../src/server.js';
import { parseGitDiffStatZ } from '../src/shared/diffSummary.js';
import { createPatchLoadCoordinator, normalizeDiffPayload } from '../src/web/progressiveDiff.js';

function runGit(cwd: string, ...args: string[]) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(result.stderr?.trim() || result.error?.message || 'git failed');
  }
  return result.stdout;
}

describe('Two-phase progressive Git diff loading', () => {
  let root: string;
  const authHeaders = { 'x-review-token': 'test-token' };

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'local-diff-progressive-')));
    runGit(root, 'init', '-q');
    runGit(root, 'config', 'user.email', 'test@example.com');
    runGit(root, 'config', 'user.name', 'Test');
    await writeFile(join(root, 'alpha.ts'), 'export const a = 1;\nexport const b = 2;\n');
    await writeFile(join(root, 'move-me.ts'), 'line1\nline2\nline3\nline4\n');
    await writeFile(join(root, '[glob]*.ts'), 'before\n');
    runGit(root, 'add', '.');
    runGit(root, 'commit', '-qm', 'initial');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('parses git diff-tree --raw --numstat --shortstat -z output including renames, binaries, and newline paths', () => {
    const sample = [
      'eb04f030838555df79b3a4216e9f6fde0e400b59\n:100644 100644 1111111111111111111111111111111111111111 2222222222222222222222222222222222222222 M',
      'odd\nname.ts',
      ':100644 100644 3333333333333333333333333333333333333333 4444444444444444444444444444444444444444 R090',
      'old.ts',
      'new.ts',
      ':000000 100644 0000000000000000000000000000000000000000 5555555555555555555555555555555555555555 A',
      'logo.png',
      '3\t1\todd\nname.ts',
      '1\t0\t',
      'old.ts',
      'new.ts',
      '-\t-\tlogo.png',
      ' 3 files changed, 4 insertions(+), 1 deletion(-)\n',
    ].join('\0');

    const parsed = parseGitDiffStatZ(sample);
    assert.equal(parsed.files.length, 3);
    assert.deepEqual(parsed.totals, { filesChanged: 3, added: 4, deleted: 1 });
    assert.equal(parsed.files[0]?.name, 'odd\nname.ts');
    assert.equal(parsed.files[0]?.oldSha, '1111111111111111111111111111111111111111');
    assert.equal(parsed.files[1]?.name, 'new.ts');
    assert.equal(parsed.files[1]?.oldPath, 'old.ts');
    assert.equal(parsed.files[2]?.name, 'logo.png');
    assert.equal(parsed.files[2]?.binary, true);
  });

  test('populates Phase 1 file summaries and counts, then serves individual Phase 2 file patches on demand', async () => {
    await writeFile(join(root, 'alpha.ts'), 'export const a = 1;\nexport const b = 20;\nexport const c = 30;\n');
    await rename(join(root, 'move-me.ts'), join(root, 'moved.ts'));
    await writeFile(join(root, 'moved.ts'), 'line1\nline2\nline3\nline4\nline5\n');
    await writeFile(join(root, '[glob]*.ts'), 'after\n');
    await writeFile(join(root, 'untracked.ts'), 'export const fresh = true;\n');
    runGit(root, 'add', 'move-me.ts', 'moved.ts');

    const baseCommit = runGit(root, 'rev-parse', 'HEAD').trim();
    const app = createApp(root, 'test-token');

    const summaryRes = await app(new Request('http://localhost/api/diff-summary?mode=all', { headers: authHeaders }));
    assert.equal(summaryRes.status, 200);
    const summary = await summaryRes.json() as Awaited<ReturnType<typeof getDiffSummary>>;

    assert.equal(summary.files.length, 4);
    assert.equal(summary.totals.filesChanged, 4);
    assert.equal(summary.totals.added, 5);
    assert.equal(summary.totals.deleted, 2);

    const movedEntry = summary.files.find(f => f.name === 'moved.ts');
    assert.ok(movedEntry);
    assert.equal(movedEntry.oldPath, 'move-me.ts');
    assert.equal(movedEntry.added, 1);
    assert.equal(movedEntry.deleted, 0);

    const untrackedEntry = summary.files.find(f => f.name === 'untracked.ts');
    assert.ok(untrackedEntry);
    assert.equal(untrackedEntry.untracked, true);
    assert.equal(untrackedEntry.added, 1);

    // Fetch individual patches lazily via /api/diff-patch
    const movedPatchRes = await app(
      new Request('http://localhost/api/diff-patch?mode=all&path=moved.ts&oldPath=move-me.ts', { headers: authHeaders }),
    );
    assert.equal(movedPatchRes.status, 200);
    const movedPatch = (await movedPatchRes.json() as { patch: string }).patch;
    assert.match(movedPatch, /rename from move-me\.ts/);
    assert.match(movedPatch, /rename to moved\.ts/);
    assert.match(movedPatch, /\+line5/);

    const globPatch = await getFilePatch(root, 'all', '[glob]*.ts');
    assert.match(globPatch, /diff --git a\/\[glob\]\*\.ts b\/\[glob\]\*\.ts/);
    assert.match(globPatch, /\+after/);

    const untrackedPatch = await getFilePatch(root, 'all', 'untracked.ts');
    assert.equal(untrackedEntry.patch, untrackedPatch);
    assert.match(untrackedPatch, /new file mode/);
    assert.match(untrackedPatch, /\+export const fresh = true;/);

    // Verify staged vs working scopes and git diff-tree commit comparison
    const stagedSummary = await getDiffSummary(root, 'staged');
    assert.deepEqual(stagedSummary.files.map(f => f.name), ['moved.ts']);

    const workingSummary = await getDiffSummary(root, 'working');
    assert.ok(workingSummary.files.some(f => f.name === 'alpha.ts'));
    assert.ok(workingSummary.files.some(f => f.name === 'untracked.ts'));

    runGit(root, 'add', '.');
    runGit(root, 'commit', '-qm', 'second');
    const headCommit = runGit(root, 'rev-parse', 'HEAD').trim();
    const treeSummary = await getDiffTreeSummary(root, baseCommit, headCommit);
    assert.equal(treeSummary.totals.filesChanged, 4);

    // Rejects unauthorized and unsafe paths
    assert.equal((await app(new Request('http://localhost/api/diff-summary'))).status, 403);
    assert.equal((await app(new Request('http://localhost/api/diff-patch?path=alpha.ts'))).status, 403);
    assert.equal((await app(new Request('http://localhost/api/diff-patch?path=../secret', { headers: authHeaders }))).status, 400);
  });

  test('reuses small added patches on demand and limits eager formatting to the first 32 entries', async () => {
    await writeFile(join(root, 'a.txt'), 'x'.repeat(4097));
    await Promise.all(Array.from({ length: 32 }, (_, i) => writeFile(join(root, `b${i}.txt`), 'small')));
    const { files } = normalizeDiffPayload(await getDiffSummary(root));
    assert.equal(files[0].patch, undefined);
    assert.equal(files[32].patch, undefined);
    const coordinator = createPatchLoadCoordinator(async () => assert.fail('unexpected patch fetch'));
    const file = files[1];
    const patch = await coordinator.request({
      key: file.name, mode: 'all', ignoreWhitespace: false, path: file.name,
      signature: file.signature, patch: file.patch,
    });
    assert.equal(patch, await getFilePatch(root, 'all', file.name));
  });

  test('matches individual patches in request order across modes and validates the whole batch', async () => {
    const app = createApp(root, 'test-token');
    const paths = ['alpha.ts', '[glob]*.ts', 'odd\nname.ts', 'missing'];
    const batch = (mode: string, paths: string[], headers = authHeaders) => app(new Request('http://localhost/api/diff-patches', {
      method: 'POST', headers, body: JSON.stringify({ mode, paths, ignoreWhitespace: true }),
    }));
    for (const path of paths.slice(0, 3)) await writeFile(join(root, path), 'staged value\n');
    runGit(root, 'add', '.');
    for (const path of paths.slice(0, 3)) await writeFile(join(root, path), 'working value\n');
    for (const mode of ['all', 'working', 'staged']) {
      const expected = await Promise.all(paths.map(path => getFilePatch(root, mode, path, { ignoreWhitespace: true })));
      assert.deepEqual(await (await batch(mode, paths)).json(), expected.map(patch => patch || null));
    }
    assert.equal((await batch('all', paths, { 'x-review-token': 'wrong' })).status, 403);
    for (const invalid of [[], ['alpha.ts', '../secret'], Array(33).fill('alpha.ts')]) {
      assert.equal((await batch('all', invalid)).status, 400);
    }
    assert.equal((await batch('invalid', paths)).status, 400);
  });

  test('loads staged and working contents separately before the first commit', async () => {
    runGit(root, 'checkout', '--orphan', 'unborn');
    await writeFile(join(root, 'alpha.ts'), 'unstaged\n');
    assert.match(await getFilePatch(root, 'staged', 'alpha.ts'), /\+export const a/);
    assert.match(await getFilePatch(root, 'all', 'alpha.ts'), /\+unstaged/);
  });

  test('batches background requests, prioritizes selections and retries only missing patches', async () => {
    const calls: string[][] = [];
    const coordinator = createPatchLoadCoordinator(async req => {
      calls.push([req.path]);
      return req.path;
    }, 1, async requests => {
      calls.push(requests.map(req => req.path));
      return ['a', null];
    });
    const request = (path: string) => ({ key: path, mode: 'all', ignoreWhitespace: false, path, signature: path });
    const pending = ['a', 'b', 'c'].map(path => coordinator.request(request(path)));
    assert.equal(coordinator.request(request('c'), 'high'), pending[2]);
    assert.deepEqual(await Promise.all(pending), ['a', 'b', 'c']);
    assert.deepEqual(calls, [['c'], ['a', 'b'], ['b']]);
    const cancelled = coordinator.request(request('d'));
    coordinator.reset();
    await assert.rejects(cancelled, { name: 'AbortError' });
  });

  test('deduplicates lazy patch requests and promotes selected files ahead of background scroll prefetches', async () => {
    const order: string[] = [];
    const resolvers = new Map<string, (value: string) => void>();

    const coordinator = createPatchLoadCoordinator((req) => {
      order.push(req.path);
      return new Promise<string>(resolve => {
        resolvers.set(req.path, resolve);
      });
    }, 2);

    const p1 = coordinator.request({ key: '1', mode: 'all', ignoreWhitespace: false, path: 'a.ts', signature: 's1' }, 'normal');
    const p2 = coordinator.request({ key: '2', mode: 'all', ignoreWhitespace: false, path: 'b.ts', signature: 's2' }, 'normal');
    const p3 = coordinator.request({ key: '3', mode: 'all', ignoreWhitespace: false, path: 'c.ts', signature: 's3' }, 'high');
    const p4 = coordinator.request({ key: '4', mode: 'all', ignoreWhitespace: false, path: 'd.ts', signature: 's4' }, 'normal');
    // Duplicate + upgrade d.ts to high priority (user clicked d.ts in sidebar)
    const p4High = coordinator.request({ key: '4', mode: 'all', ignoreWhitespace: false, path: 'd.ts', signature: 's4' }, 'high');
    assert.equal(p4, p4High, 'deduplicates in-flight/queued request by key');
    assert.deepEqual(order, ['a.ts', 'b.ts']);

    resolvers.get('a.ts')!('patch-a');
    assert.equal(await p1, 'patch-a');
    await Promise.resolve();
    // d.ts was promoted ahead of c.ts
    assert.deepEqual(order, ['a.ts', 'b.ts', 'd.ts']);

    resolvers.get('b.ts')!('patch-b');
    resolvers.get('d.ts')!('patch-d');
    await Promise.all([p2, p4High]);
    await Promise.resolve();
    assert.deepEqual(order, ['a.ts', 'b.ts', 'd.ts', 'c.ts']);
    resolvers.get('c.ts')!('patch-c');
    assert.equal(await p3, 'patch-c');

    const normalized = normalizeDiffPayload({
      files: [{ name: 'a.ts', added: 3, deleted: 1, signature: 'sig-a' }],
      totals: { filesChanged: 1, added: 3, deleted: 1 },
    });
    assert.deepEqual(normalized.fileNames, ['a.ts']);
    assert.deepEqual(normalized.totals, { added: 3, deleted: 1 });
  });
});
