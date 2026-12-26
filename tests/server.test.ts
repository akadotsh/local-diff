import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'node:http';
import { FSWatcher } from 'chokidar';
import { createApp, findRepository, getSnapshot, isIgnoredWatchPath, startServer } from '../src/server.js';

let root: string;
function runGit(cwd: string, ...args: string[]) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.error || result.status !== 0) throw new Error(result.stderr?.trim() || result.error?.message || 'git failed');
  return result.stdout;
}
const git = (...args: string[]) => runGit(root, ...args);

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'local-diff-')));
  runGit(root, 'init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  await writeFile(join(root, 'mod.txt'), 'before\n');
  await writeFile(join(root, 'del.txt'), 'delete me\n');
  await writeFile(join(root, 'removed.txt'), 'remove me\n');
  git('add', '.');
  git('commit', '-qm', 'base');
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('Git integration', () => {
  test('detects repository root and rejects directories outside Git', async () => {
    assert.equal(findRepository(root), await realpath(root));
    const outside = await mkdtemp(join(tmpdir(), 'not-git-'));
    try { assert.throws(() => findRepository(outside), /Not inside a Git repository/); }
    finally { await rm(outside, { recursive: true, force: true }); }
  });
  test('returns an empty patch for a clean repository', async () => { assert.equal((await getSnapshot(root)).patch, ''); });
  test('returns valid patches for staged/unstaged and all change kinds', async () => {
    await writeFile(join(root, 'mod.txt'), 'after\n');
    await writeFile(join(root, 'add.txt'), 'new\n');
    await rename(join(root, 'del.txt'), join(root, 'renamed.txt'));
    await rm(join(root, 'removed.txt'));
    git('add', 'mod.txt', 'del.txt', 'renamed.txt', 'removed.txt');
    await writeFile(join(root, 'renamed.txt'), 'delete me\n');
    git('add', '-A');
    await writeFile(join(root, 'mod.txt'), 'after unstaged\n');
    const all = await getSnapshot(root);
    const staged = await getSnapshot(root, 'staged');
    const working = await getSnapshot(root, 'working');
    assert.match(all.patch, /diff --git/);
    assert.match(all.patch, /\+\+\+ b\/add\.txt/);
    assert.match(all.patch, /deleted file mode/);
    assert.match(all.patch, /rename from del\.txt/);
    assert.equal(all.patch.split('diff --git a/mod.txt').length - 1, 1);
    assert.match(staged.patch, /after/);
    assert.match(working.patch, /after unstaged/);
    if (!globalThis.navigator) Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Node.js', platform: 'linux', maxTouchPoints: 0 }, configurable: true });
    const pierre = await import('@pierre/diffs');
    const parsed = pierre.parsePatchFiles(all.patch);
    assert.ok(parsed[0]?.files.length >= 4);
    assert.ok(parsed[0]?.files.some(file => file.name === 'add.txt'));
  });
  test('validates diff mode and surfaces Git errors', async () => {
    await assert.rejects(getSnapshot(root, 'invalid'), /Unknown diff mode/);
    assert.throws(() => findRepository('/'), /Not inside a Git repository/);
  });
  test('handles an empty repository without commits and empty untracked files', async () => {
    const empty = await realpath(await mkdtemp(join(tmpdir(), 'local-diff-empty-')));
    try {
      runGit(empty, 'init', '-q');
      assert.equal((await getSnapshot(empty)).patch, '');
      await writeFile(join(empty, 'empty.ts'), '');
      const patch = (await getSnapshot(empty)).patch;
      assert.match(patch, /new file mode 100644/);
      assert.doesNotMatch(patch, /@@ -0,0 \+1/);
      await writeFile(join(empty, 'staged.ts'), 'index version\n');
      runGit(empty, 'add', 'staged.ts');
      await writeFile(join(empty, 'staged.ts'), 'working version\n');
      const combined = (await getSnapshot(empty)).patch;
      assert.match(combined, /working version/);
      assert.equal(combined.split('diff --git a/staged.ts').length - 1, 1);
    } finally { await rm(empty, { recursive: true, force: true }); }
  });
  test('does not read an untracked symlink that escapes the repository', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'local-diff-outside-'));
    try {
      await writeFile(join(outside, 'secret.ts'), 'local secret\n');
      await symlink(join(outside, 'secret.ts'), join(root, 'escape.ts'));
      assert.doesNotMatch((await getSnapshot(root)).patch, /local secret/);
    } finally { await rm(outside, { recursive: true, force: true }); }
  });
  test('skips untracked nested repositories instead of reading directories as files', async () => {
    const nested = join(root, 'nested');
    await mkdir(nested);
    runGit(nested, 'init', '-q');
    await writeFile(join(nested, 'file.ts'), 'nested source');
    assert.equal((await getSnapshot(root)).patch, '');
  });
  test('keeps a large text diff bounded and complete', async () => {
    const content = Array.from({ length: 5000 }, (_, i) => `export const line${i} = ${i};`).join('\n') + '\n';
    await writeFile(join(root, 'large.ts'), content);
    const patch = (await getSnapshot(root)).patch;
    assert.match(patch, /large\.ts/);
    assert.match(patch, /export const line4999 = 4999;/);
  });
  test('untracked patches preserve quoted filenames and missing final newlines', async () => {
    await writeFile(join(root, 'bell\x07.ts'), 'no final newline');
    await writeFile(join(root, 'café\n.ts'), 'with final newline\n');
    const patch = (await getSnapshot(root)).patch;
    const checked = spawnSync('git', ['apply', '--check', '--reverse', '-'], { cwd: root, input: patch, encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr);
  });
  test('includes untracked files even when repository root is passed through a symlink', async () => {
    const aliasDir = await mkdtemp(join(tmpdir(), 'local-diff-alias-'));
    try {
      const aliasRoot = join(aliasDir, 'repo-link');
      await symlink(root, aliasRoot);
      await writeFile(join(root, 'untracked.ts'), 'export const ok = true;\n');
      const snapshot = await getSnapshot(aliasRoot);
      assert.match(snapshot.patch, /untracked\.ts/);
      assert.match(snapshot.patch, /\+export const ok = true;/);
    } finally {
      await rm(aliasDir, { recursive: true, force: true });
    }
  });
});

describe('HTTP API', () => {
  const authHeaders = { 'x-review-token': 'test-token' };
  const stagingRequest = (path: string, action = 'stage') => new Request('http://localhost/api/stage', {
    method: 'POST', headers: authHeaders, body: JSON.stringify({ path, action }),
  });
  test('stages and unstages only the selected file, preserving working content and refreshing status', async () => {
    const app = createApp(root, 'test-token');
    await writeFile(join(root, 'mod.txt'), 'staged version\n');
    await writeFile(join(root, 'other.txt'), 'leave alone\n');
    await app(new Request('http://localhost/api/files', { headers: authHeaders }));
    assert.equal((await app(stagingRequest('mod.txt'))).status, 200);
    assert.equal(git('show', ':mod.txt'), 'staged version\n');
    assert.equal(git('diff', '--cached', '--name-only'), 'mod.txt\n');
    await writeFile(join(root, 'mod.txt'), 'working version\n');
    const snapshot = await (await app(new Request('http://localhost/api/diff', { headers: authHeaders }))).json() as { statuses: Record<string, string> };
    assert.equal(snapshot.statuses['mod.txt'], 'MM');
    assert.equal((await app(stagingRequest('mod.txt', 'unstage'))).status, 200);
    assert.equal(git('diff', '--cached'), '');
    assert.match((await getSnapshot(root, 'working')).patch, /working version/);
    const listing = await (await app(new Request('http://localhost/api/files', { headers: authHeaders }))).json() as { statuses: Record<string, string> };
    assert.equal(listing.statuses['mod.txt'], ' M');
  });
  test('handles deletions, staged renames with further edits, and literal pathspec characters', async () => {
    const app = createApp(root, 'test-token');
    await rm(join(root, 'removed.txt'));
    assert.equal((await app(stagingRequest('removed.txt'))).status, 200);
    assert.match(git('diff', '--cached', '--name-status'), /D\s+removed.txt/);
    assert.equal((await app(stagingRequest('removed.txt', 'unstage'))).status, 200);
    git('mv', 'del.txt', 'renamed.txt');
    await writeFile(join(root, 'renamed.txt'), 'delete me\nextra\n');
    assert.equal((await app(stagingRequest('renamed.txt'))).status, 200);
    assert.equal((await app(stagingRequest('renamed.txt', 'unstage'))).status, 200);
    assert.equal(git('diff', '--cached'), '');
    await writeFile(join(root, '[file]*.txt'), 'literal\n');
    await writeFile(join(root, 'file-other.txt'), 'untouched\n');
    assert.equal((await app(stagingRequest('[file]*.txt'))).status, 200);
    assert.equal(git('diff', '--cached', '--name-only'), '[file]*.txt\n');
  });
  test('supports staging and unstaging before the first commit', async () => {
    const empty = await realpath(await mkdtemp(join(tmpdir(), 'local-diff-stage-')));
    try {
      runGit(empty, 'init', '-q');
      await writeFile(join(empty, 'new.txt'), 'new file\n');
      const app = createApp(empty, 'test-token');
      assert.equal((await app(stagingRequest('new.txt'))).status, 200);
      const response = await app(stagingRequest('new.txt', 'unstage'));
      assert.equal(response.status, 200, await response.text());
      assert.equal(runGit(empty, 'ls-files'), '');
      assert.match((await getSnapshot(empty)).patch, /new file/);
    } finally { await rm(empty, { recursive: true, force: true }); }
  });
  test('rejects unauthorized, malformed, unsafe, unchanged and conflicted staging requests', async () => {
    const app = createApp(root, 'test-token');
    assert.equal((await app(new Request('http://localhost/api/stage', { method: 'POST' }))).status, 403);
    assert.equal((await app(new Request('http://localhost/api/stage', { headers: authHeaders }))).status, 405);
    assert.equal((await app(new Request('http://localhost/api/stage', { method: 'POST', headers: authHeaders, body: '{' }))).status, 400);
    for (const path of ['../outside', '/tmp/outside', '.git/config', 'folder/../mod.txt', ':/*']) {
      assert.equal((await app(stagingRequest(path))).status, path === ':/*' ? 409 : 400);
    }
    assert.equal((await app(stagingRequest('mod.txt', 'discard'))).status, 400);
    assert.equal((await app(stagingRequest('mod.txt'))).status, 409);
    const blob = git('rev-parse', 'HEAD:mod.txt').trim();
    const result = spawnSync('git', ['update-index', '--index-info'], { cwd: root, input: `0 ${'0'.repeat(40)}\tmod.txt\n100644 ${blob} 1\tmod.txt\n100644 ${blob} 2\tmod.txt\n100644 ${blob} 3\tmod.txt\n`, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal((await app(stagingRequest('mod.txt'))).status, 409);
  });
  test('reports the Rex session associated with a viewer server and enforces loopback host and token checks', async () => {
    const previous = process.env.REX_SESSION;
    process.env.REX_SESSION = 'session:viewer';
    try {
      const app = createApp(root, 'test-token');
      const status = await app(new Request('http://localhost/api/status'));
      assert.equal(status.status, 200);
      assert.deepEqual(await status.json(), { app: 'local-diff', root, session: 'session:viewer' });
      assert.equal((await app(new Request('http://evil.example/api/status'))).status, 403);
      assert.equal((await app(new Request('http://evil.example/api/diff', { headers: authHeaders }))).status, 403);
      assert.equal((await app(new Request('http://localhost/api/diff'))).status, 403);
      assert.equal((await app(new Request('http://localhost/events'))).status, 403);
      const response = await app(new Request('http://localhost/api/diff', { headers: authHeaders }));
      assert.equal((await response.json() as { session: string }).session, 'session:viewer');
    } finally {
      if (previous === undefined) delete process.env.REX_SESSION;
      else process.env.REX_SESSION = previous;
    }
  });

  test('serves diffs, validates review writes, persists reviews, and handles errors', async () => {
    const app = createApp(root, 'test-token', join(root, 'reviews.json'));
    const get = await app(new Request('http://localhost/api/diff', { headers: authHeaders }));
    assert.equal(get.status, 200);
    assert.equal((await get.json() as { root: string }).root, root);
    assert.equal((await app(new Request('http://localhost/api/diff?mode=nope', { headers: authHeaders }))).status, 400);
    assert.equal((await app(new Request('http://localhost/api/reviews'))).status, 403);
    assert.equal((await app(new Request('http://localhost/api/reviews', { method: 'POST', body: '[]' }))).status, 403);
    assert.equal((await app(new Request('http://localhost/api/reviews', { method: 'POST', headers: authHeaders, body: '{}' }))).status, 400);
    const saved = await app(new Request('http://localhost/api/reviews', { method: 'POST', headers: authHeaders, body: '[{"body":"note"}]' }));
    assert.equal(saved.status, 200);
    assert.deepEqual(await (await app(new Request('http://localhost/api/reviews', { headers: authHeaders }))).json(), [{ body: 'note' }]);
    assert.equal((await app(new Request('http://localhost/missing'))).status, 404);
  });
  test('lists only foreground coding agents and rechecks before inserting text', async () => {
    const previous = process.env.REX_SESSION;
    process.env.REX_SESSION = 'session:test';
    const calls: string[][] = [];
    let agentRunning = true;
    const fake = (args: string[]) => {
      calls.push(args);
      if (args[0] === 'send') return { status: 0, stdout: '', stderr: '' };
      if (args[1] === 'ls') return { status: 0, stdout: JSON.stringify({ blocks: [
        { block_id: 'block:agent', label: 'shell' },
        { block_id: 'block:shell', label: 'Codex' },
        { block_id: 'block:browser', label: 'browser' },
        { block_id: 'block:gone' },
      ] }), stderr: '' };
      const id = args[args.indexOf('-b') + 1];
      if (id === 'block:gone') return { status: 1, stdout: '', stderr: 'Pane closed' };
      const name = id === 'block:agent' && agentRunning ? 'codex' : id === 'block:browser' ? 'electron' : 'zsh';
      return { status: 0, stdout: JSON.stringify({ foreground: { name, cwd: '/work/project' } }), stderr: '' };
    };
    try {
      const app = createApp(root, 'test-token', join(root, 'review.json'), new Set(), fake);
      const targets = await app(new Request('http://localhost/api/targets', { headers: authHeaders }));
      assert.deepEqual(await targets.json(), { blocks: [{ id: 'block:agent', agent: 'Codex', label: 'Codex · project' }] });
      const message = 'Review this line\nDo not submit it';
      const sent = await app(new Request('http://localhost/api/send', { method: 'POST', headers: { 'x-review-token': 'test-token', 'content-type': 'application/json' }, body: JSON.stringify({ blockId: 'block:agent', message }) }));
      assert.equal(sent.status, 200);
      assert.deepEqual(calls.at(-1), ['send', '-s', 'session:test', '-b', 'block:agent', message]);
      const rejected = await app(new Request('http://localhost/api/send', { method: 'POST', headers: { 'x-review-token': 'test-token', 'content-type': 'application/json' }, body: JSON.stringify({ blockId: 'block:other', message }) }));
      assert.equal(rejected.status, 403);
      agentRunning = false;
      const exited = await app(new Request('http://localhost/api/send', { method: 'POST', headers: { 'x-review-token': 'test-token', 'content-type': 'application/json' }, body: JSON.stringify({ blockId: 'block:agent', message }) }));
      assert.equal(exited.status, 403);
      assert.equal(calls.filter(args => args[0] === 'send').length, 1);
      assert.deepEqual(await (await app(new Request('http://localhost/api/targets', { headers: authHeaders }))).json(), { blocks: [] });
    } finally { if (previous === undefined) delete process.env.REX_SESSION; else process.env.REX_SESSION = previous; }
  });
  test('detects agy, node-wrapped agents, and busy agents running subcommands while prioritizing current repo panes', async () => {
    const previous = process.env.REX_SESSION;
    process.env.REX_SESSION = 'session:test';
    const rootName = root.split(/[\\/]/).filter(Boolean).pop();
    const fake = (args: string[]) => {
      if (args[1] === 'ls') {
        return {
          status: 0,
          stdout: JSON.stringify({
            blocks: [
              { block_id: 'block:other-codex' },
              { block_id: 'block:local-agy' },
              { block_id: 'block:busy-claude' },
              { block_id: 'block:node-gemini' },
            ],
          }),
          stderr: '',
        };
      }
      const id = args[args.indexOf('-b') + 1];
      const byId: Record<string, unknown> = {
        'block:other-codex': { foreground: { name: 'codex', cwd: '/work/other-repo' } },
        'block:local-agy': { foreground: { name: 'agy', path: '/Users/dev/.local/bin/agy', cwd: root } },
        'block:busy-claude': {
          foreground: { name: 'git', cwd: '/work/other-repo' },
          ancestors: [{ name: 'claude', cwd: '/work/other-repo' }, { name: 'zsh' }],
        },
        'block:node-gemini': {
          foreground: {
            name: 'node',
            script: '/opt/homebrew/lib/node_modules/@google/gemini-cli/dist/index.js',
            cwd: '/work/other-repo',
          },
        },
      };
      return { status: 0, stdout: JSON.stringify(byId[id] ?? {}), stderr: '' };
    };
    try {
      const app = createApp(root, 'test-token', join(root, 'review.json'), new Set(), fake);
      const targets = await app(new Request('http://localhost/api/targets', { headers: authHeaders }));
      assert.deepEqual(await targets.json(), {
        blocks: [
          { id: 'block:local-agy', agent: 'Antigravity', label: `Antigravity · ${rootName}`, inRepo: true },
          { id: 'block:other-codex', agent: 'Codex', label: 'Codex · other-repo' },
          { id: 'block:busy-claude', agent: 'Claude', label: 'Claude · other-repo' },
          { id: 'block:node-gemini', agent: 'Gemini', label: 'Gemini · other-repo' },
        ],
      });
    } finally {
      if (previous === undefined) delete process.env.REX_SESSION;
      else process.env.REX_SESSION = previous;
    }
  });
  test('uses live reported app identities and falls back to process detection for unusable status', async () => {
    const previous = process.env.REX_SESSION;
    process.env.REX_SESSION = 'session:test';
    const owner = { pid: 42, name: 'node' };
    const live = { state: 'working', app: 'antigravity-cli', owner };
    const cases = [
      { record: live, expected: 'Antigravity' },
      { record: { ...live, state: 'idle' }, expected: 'Antigravity' },
      { record: { ...live, state: 'blocked', app: undefined, effective_app: 'claude-code' }, expected: 'Claude' },
      { record: { ...live, state: 'done' }, expected: 'Codex' },
      { record: { ...live, state: 'error' }, expected: 'Codex' },
      { record: { ...live, app: 'unknown' }, expected: 'Codex' },
      { record: { ...live, app: '__proto__' }, expected: 'Codex' },
      { record: { ...live, owner: undefined }, expected: 'Codex' },
      { record: { ...live, owner: { ...owner, pid: 99 } }, expected: 'Codex' },
      { record: { ...live, owner: { ...owner, name: 'zsh' } }, expected: 'Codex' },
      { record: null, expected: 'Codex' },
      { stdout: '{', expected: 'Codex' },
      { stdout: '{}', expected: 'Codex' },
      { status: 1, expected: 'Codex' },
      { throws: true, expected: 'Codex' },
      { record: live, unknownProcess: true, expected: 'Antigravity' },
      { record: { ...live, owner: { ...owner, pid: 99 } }, unknownProcess: true, expected: undefined },
    ];
    try {
      for (const scenario of cases) {
        const fake = (args: string[]) => {
          if (args[1] === 'ls') return { status: 0, stdout: JSON.stringify({ blocks: [{ block_id: 'block:agent' }] }), stderr: '' };
          if (args.at(-1) === 'program_status') {
            if (scenario.throws) throw new Error('Status unavailable');
            return { status: scenario.status ?? 0, stdout: scenario.stdout ?? JSON.stringify({ records: [scenario.record] }), stderr: '' };
          }
          return { status: 0, stdout: JSON.stringify({
            foreground: { pid: 43, name: 'git', cwd: '/work/project' },
            ancestors: [{ ...owner, cwd: '/work/project', script: scenario.unknownProcess ? undefined : '/opt/node_modules/@openai/codex/bin/codex.js' }],
          }), stderr: '' };
        };
        const app = createApp(root, 'test-token', join(root, 'review.json'), new Set(), fake);
        const response = await app(new Request('http://localhost/api/targets', { headers: authHeaders }));
        assert.deepEqual(await response.json(), { blocks: scenario.expected ? [
          { id: 'block:agent', agent: scenario.expected, label: `${scenario.expected} · project` },
        ] : [] }, JSON.stringify(scenario));
      }
    } finally {
      if (previous === undefined) delete process.env.REX_SESSION;
      else process.env.REX_SESSION = previous;
    }
  });
  test('returns a helpful response when the frontend has not been built', async () => {
    const previous = process.env.LOCAL_DIFF_DIST_DIR;
    process.env.LOCAL_DIFF_DIST_DIR = join(root, 'missing-dist');
    try {
      const app = createApp(root, 'test-token');
      const response = await app(new Request('http://localhost/'));
      assert.equal(response.status, 503);
      assert.match(await response.text(), /Build the frontend first/);
    } finally {
      if (previous === undefined) delete process.env.LOCAL_DIFF_DIST_DIR;
      else process.env.LOCAL_DIFF_DIST_DIR = previous;
    }
  });
  test('ignores heavy cache, dependency, and git metadata paths in the watcher', () => {
    for (const ignored of [
      '.pnpm-store/v3/files/abc',
      'packages/app/node_modules/react/index.js',
      '.nx/cache/123',
      '.git/objects/ab/cdef',
      '.git/index.lock',
      '/repo/.git/local-diff.json',
      'apps/web/.next/trace',
    ]) {
      assert.equal(isIgnoredWatchPath(ignored), true, `expected ignored: ${ignored}`);
    }
    for (const watched of [
      'src/index.ts',
      'packages/ai/core/generate-text.ts',
      '.git/HEAD',
      '.git/index',
    ]) {
      assert.equal(isIgnoredWatchPath(watched), false, `expected watched: ${watched}`);
    }
  });
  test('keeps serving and refreshing files after native watchers run out of handles', async t => {
    const previousWatcher = process.env.LOCAL_DIFF_WATCHER;
    process.env.LOCAL_DIFF_WATCHER = 'chokidar';
    const watchers: FSWatcher[] = [];
    const ready: Promise<unknown[]>[] = [];
    const add = FSWatcher.prototype.add;
    t.mock.method(FSWatcher.prototype, 'add', function (this: FSWatcher, ...args: Parameters<FSWatcher['add']>) {
      if (args[0] === root) {
        watchers.push(this);
        ready.push(once(this, 'ready', { signal: AbortSignal.timeout(10000) }));
      }
      return add.call(this, ...args);
    });
    let server: Awaited<ReturnType<typeof startServer>>;
    try {
      server = await startServer(root, 0, 'test-token');
    } catch (error) {
      if (previousWatcher === undefined) delete process.env.LOCAL_DIFF_WATCHER;
      else process.env.LOCAL_DIFF_WATCHER = previousWatcher;
      if (['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code || '')) {
        t.skip('loopback binding is restricted in this environment');
        return;
      }
      throw error;
    }
    try {
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const url = `http://127.0.0.1:${address.port}`;
      await ready[0];
      watchers[0].emit('error', Object.assign(new Error('too many open files'), { code: 'EMFILE' }));
      watchers[0].emit('error', Object.assign(new Error('too many open files'), { code: 'EMFILE' }));
      assert.equal(watchers.length, 2);
      assert.equal(watchers[0].closed, true);
      assert.equal(watchers[1].options.usePolling, true);
      await ready[1];
      let statusResponse: Response;
      try {
        statusResponse = await fetch(url + '/api/status');
      } catch (error) {
        const code = ((error as { cause?: NodeJS.ErrnoException })?.cause?.code) || (error as NodeJS.ErrnoException).code || '';
        if (['EPERM', 'EACCES'].includes(code)) {
          t.skip('loopback connections are restricted in this environment');
          return;
        }
        throw error;
      }
      assert.equal(statusResponse.status, 200);
      await fetch(url + '/api/files', { headers: authHeaders });
      const changed = once(watchers[1], 'all', { signal: AbortSignal.timeout(10000) });
      await writeFile(join(root, 'after-fallback.txt'), 'still watching\n');
      await changed;
      const listing = await (await fetch(url + '/api/files', { headers: authHeaders })).json() as { paths: string[] };
      assert.ok(listing.paths.includes('after-fallback.txt'));
    } finally {
      if (previousWatcher === undefined) delete process.env.LOCAL_DIFF_WATCHER;
      else process.env.LOCAL_DIFF_WATCHER = previousWatcher;
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      assert.equal(watchers[1]?.closed, true);
    }
  });
  test('keeps active HTTP requests alive until the last response closes, then idles out', { timeout: 5000 }, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let server: Awaited<ReturnType<typeof startServer>>;
    try { server = await startServer(root, 0, 'test-token', 60); }
    catch (error) {
      if (['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code || '')) {
        t.skip('loopback binding is restricted in this environment');
        return;
      }
      throw error;
    }
    const requests: ClientRequest[] = [];
    try {
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const pending: { request: ClientRequest; response: Promise<IncomingMessage>; closed: Promise<unknown[]> }[] = [];
      for (let index = 0; index < 2; index++) {
        const received = once(server, 'request');
        const request = httpRequest(`http://127.0.0.1:${address.port}/api/reviews`, { method: 'POST', headers: authHeaders });
        requests.push(request);
        const response = new Promise<IncomingMessage>((resolve, reject) => {
          request.once('response', resolve);
          request.once('error', reject);
        });
        void response.catch(() => {});
        request.write('{');
        const [, outgoing] = await received;
        pending.push({ request, response, closed: once(outgoing, 'close') });
      }
      t.mock.timers.tick(61);
      assert.equal(server.listening, true, 'in-flight requests prevent idle shutdown');
      for (const [index, item] of pending.entries()) {
        item.request.end('}');
        const response = await item.response;
        assert.equal(response.statusCode, 400);
        for await (const _chunk of response) { /* drain the response */ }
        await item.closed;
        if (index === 0) {
          t.mock.timers.tick(61);
          assert.equal(server.listening, true, 'one unfinished request still prevents idle shutdown');
        }
      }
      t.mock.timers.tick(59);
      assert.equal(server.listening, true);
      const closed = once(server, 'close');
      t.mock.timers.tick(1);
      await closed;
      assert.equal(server.listening, false);
    } finally {
      for (const request of requests) request.destroy();
      if (server.listening) {
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
      }
    }
  });
  test('starts a local HTTP server, serves authenticated diffs, and stops cleanly or on idle timeout', async t => {
    let server: Awaited<ReturnType<typeof startServer>>;
    try { server = await startServer(root, 0, 'test-token', 60); }
    catch (error) {
      if (['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code || '')) {
        t.skip('loopback binding is restricted in this environment');
        return;
      }
      throw error;
    }
    try {
      const closed = once(server, 'close');
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      let response: Response;
      try {
        response = await fetch(`http://127.0.0.1:${address.port}/api/diff`, { headers: authHeaders });
      } catch (error) {
        const code = ((error as { cause?: NodeJS.ErrnoException })?.cause?.code) || (error as NodeJS.ErrnoException).code || '';
        if (['EPERM', 'EACCES'].includes(code)) {
          t.skip('loopback connections are restricted in this environment');
          return;
        }
        throw error;
      }
      assert.equal(response.status, 200);
      assert.equal((await response.json() as { root: string }).root, root);
      await closed;
      assert.equal(server.listening, false);
    } finally {
      if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});

describe('repository explorer', () => {
  const headers = { 'x-review-token': 'test-token' };
  const request = (path: string) => new Request('http://localhost' + path, { headers });
  test('lists tracked, deleted, unusual and untracked paths while respecting ignores and status changes', async () => {
    await writeFile(join(root, '.gitignore'), 'ignored/\nsecret.txt\n');
    await writeFile(join(root, 'secret.txt'), 'secret');
    await mkdir(join(root, 'ignored'));
    await writeFile(join(root, 'ignored', 'generated.js'), 'ignored');
    await writeFile(join(root, 'odd\nname.ts'), 'export {};');
    await rm(join(root, 'del.txt'));
    const app = createApp(root, 'test-token');
    assert.equal((await app(new Request('http://localhost/api/files'))).status, 403);
    assert.equal((await app(new Request('http://evil.example/api/files', { headers }))).status, 403);
    const first = await (await app(request('/api/files'))).json() as { paths: string[]; statuses: Record<string, string> };
    assert.ok(first.paths.includes('mod.txt'));
    assert.ok(first.paths.includes('del.txt'));
    assert.ok(first.paths.includes('odd\nname.ts'));
    assert.ok(!first.paths.includes('secret.txt'));
    assert.ok(!first.paths.some(path => path.startsWith('ignored/')));
    assert.equal(first.statuses['odd\nname.ts'], '??');
    assert.equal(first.statuses['del.txt'], ' D');
    git('add', 'odd\nname.ts');
    app.invalidateFiles();
    const second = await (await app(request('/api/files'))).json() as typeof first;
    assert.equal(second.statuses['odd\nname.ts'], 'A ');
    await rename(join(root, 'odd\nname.ts'), join(root, 'renamed.ts'));
    git('add', '-A');
    app.invalidateFiles();
    assert.ok((await (await app(request('/api/files'))).json() as typeof first).paths.includes('renamed.ts'));
  });
  test('previews full and empty source, reports deleted files and rejects ignored files', async () => {
    await writeFile(join(root, 'empty.ts'), '');
    const app = createApp(root, 'test-token');
    assert.deepEqual(await (await app(request('/api/file?path=mod.txt'))).json(), { name: 'mod.txt', contents: 'before\n' });
    assert.deepEqual(await (await app(request('/api/file?path=empty.ts'))).json(), { name: 'empty.ts', contents: '' });
    await rm(join(root, 'del.txt'));
    assert.equal((await app(request('/api/file?path=del.txt'))).status, 404);
    assert.equal((await app(request('/api/file?path=.git/config'))).status, 404);
  });
  test('rejects traversal, absolute paths, external symlinks, binary and oversized files', async () => {
    const app = createApp(root, 'test-token');
    for (const path of ['../secret', '/etc/passwd', 'C:\\secret', 'a/../../secret']) {
      assert.notEqual((await app(request('/api/file?path=' + encodeURIComponent(path)))).status, 200);
    }
    await symlink('/etc/passwd', join(root, 'escape'));
    await writeFile(join(root, 'binary'), Buffer.from([0, 1, 2]));
    await writeFile(join(root, 'invalid-utf8'), Buffer.from([255, 254]));
    await writeFile(join(root, 'huge'), 'a'.repeat(1_000_001));
    app.invalidateFiles();
    assert.equal((await app(request('/api/file?path=escape'))).status, 403);
    assert.equal((await app(request('/api/file?path=binary'))).status, 415);
    assert.equal((await app(request('/api/file?path=invalid-utf8'))).status, 415);
    assert.equal((await app(request('/api/file?path=huge'))).status, 413);
  });
  test('enumerates thousands of files without loading their contents', async () => {
    await Promise.all(Array.from({ length: 3000 }, (_, index) => writeFile(join(root, `file-${index}.ts`), '')));
    const app = createApp(root, 'test-token');
    const result = await (await app(request('/api/files'))).json() as { paths: string[] };
    assert.equal(result.paths.length, 3003);
  });

  test('supports ignoreWhitespace on /api/diff and loads context files for partial diff hydration', async () => {
    await writeFile(join(root, 'mod.txt'), '  before  \n');
    const app = createApp(root, 'test-token');
    const regular = await (await app(request('/api/diff?mode=all'))).json() as { patch: string };
    assert.ok(regular.patch.includes('mod.txt'));
    const ignored = await (await app(request('/api/diff?mode=all&ignoreWhitespace=1'))).json() as { patch: string };
    assert.equal(ignored.patch, '');

    await writeFile(join(root, 'mod.txt'), 'staged\n');
    git('add', 'mod.txt');
    await writeFile(join(root, 'mod.txt'), 'working\n');

    assert.deepEqual(await (await app(request('/api/diff-files?mode=all&path=mod.txt'))).json(), {
      oldFile: { name: 'mod.txt', contents: 'before\n' },
      newFile: { name: 'mod.txt', contents: 'working\n' },
    });
    assert.deepEqual(await (await app(request('/api/diff-files?mode=working&path=mod.txt'))).json(), {
      oldFile: { name: 'mod.txt', contents: 'staged\n' },
      newFile: { name: 'mod.txt', contents: 'working\n' },
    });
    assert.deepEqual(await (await app(request('/api/diff-files?mode=staged&path=mod.txt'))).json(), {
      oldFile: { name: 'mod.txt', contents: 'before\n' },
      newFile: { name: 'mod.txt', contents: 'staged\n' },
    });
    assert.deepEqual(await (await app(request('/api/diff-files?mode=all&path=mod.txt&pureRename=1'))).json(), {
      oldFile: null,
      newFile: { name: 'mod.txt', contents: 'working\n' },
    });
    assert.equal((await app(new Request('http://localhost/api/diff-files?mode=all&path=mod.txt'))).status, 403);
    assert.equal((await app(request('/api/diff-files?mode=all&path=../secret'))).status, 400);
  });
});

describe('review checkpoints', () => {
  let storage: string;
  let oldDataHome: string | undefined;
  beforeEach(async () => {
    storage = await mkdtemp(join(tmpdir(), 'local-diff-checkpoint-test-'));
    oldDataHome = process.env.XDG_DATA_HOME;
    process.env.XDG_DATA_HOME = storage;
  });
  afterEach(async () => {
    if (oldDataHome === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = oldDataHome;
    await rm(storage, { recursive: true, force: true });
  });

  function client(app = createApp(root, 'test-token')) {
    return async (path: string, options: RequestInit = {}) => {
      const response = await app(new Request(`http://localhost/api/${path}`, {
        ...options,
        headers: { 'x-review-token': 'test-token', ...options.headers },
      }));
      assert.equal(response.status, 200, await response.clone().text());
      return response.json();
    };
  }

  test('captures staged, unstaged and untracked content without changing Git or the worktree', async () => {
    const api = client();
    await writeFile(join(root, 'mod.txt'), 'staged\n');
    git('add', 'mod.txt');
    await writeFile(join(root, 'mod.txt'), 'checkpoint content\n');
    await writeFile(join(root, 'untracked.txt'), 'untracked baseline\n');
    const index = await readFile(join(root, '.git/index'));
    const head = git('rev-parse', 'HEAD');
    const objects = git('count-objects');
    const status = git('status', '--porcelain');
    const saved = await api('checkpoint', { method: 'POST' });
    assert.ok(saved.createdAt > 0);
    assert.deepEqual(await readFile(join(root, '.git/index')), index);
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.equal(git('count-objects'), objects);
    assert.equal(git('status', '--porcelain'), status);
    assert.equal(await readFile(join(root, 'mod.txt'), 'utf8'), 'checkpoint content\n');

    git('gc', '--prune=now');
    const restarted = client();
    const unchanged = await restarted('diff-summary?mode=checkpoint');
    assert.equal(unchanged.checkpoint.createdAt, saved.createdAt);
    assert.equal(unchanged.totals.filesChanged, 0);

    await writeFile(join(root, 'mod.txt'), 'before\n');
    await writeFile(join(root, 'untracked.txt'), 'untracked edited\n');
    await writeFile(join(root, 'addition.txt'), 'new file\n');
    await rm(join(root, 'del.txt'));
    await rename(join(root, 'removed.txt'), join(root, 'renamed.txt'));
    const summary = await restarted('diff-summary?mode=checkpoint');
    assert.equal(summary.totals.filesChanged, 5);
    assert.deepEqual(summary.files.map((file: { name: string }) => file.name).sort(),
      ['addition.txt', 'del.txt', 'mod.txt', 'renamed.txt', 'untracked.txt']);
    assert.equal(summary.files.find((file: { name: string }) => file.name === 'renamed.txt').oldPath, 'removed.txt');
    const { patch } = await restarted('diff-patch?mode=checkpoint&path=mod.txt');
    assert.match(patch, /-checkpoint content\n\+before/);
    const renamed = await restarted('diff-patch?mode=checkpoint&path=renamed.txt&oldPath=removed.txt');
    assert.match(renamed.patch, /rename from removed.txt\nrename to renamed.txt/);
    const batch = await restarted('diff-patches', {
      method: 'POST',
      body: JSON.stringify({ mode: 'checkpoint', paths: ['untracked.txt', 'addition.txt', 'del.txt'] }),
    });
    assert.match(batch[0], /-untracked baseline\n\+untracked edited/);
    assert.match(batch[1], /new file mode/);
    assert.match(batch[2], /deleted file mode/);
    const context = await restarted('diff-files?mode=checkpoint&path=mod.txt');
    assert.equal(context.oldFile.contents, 'checkpoint content\n');
    assert.equal(context.newFile.contents, 'before\n');

    await writeFile(join(root, 'untracked.txt'), 'untracked baseline\n');
    const reverted = await restarted('diff-summary?mode=checkpoint');
    assert.equal(reverted.totals.filesChanged, 4);
    await restarted('checkpoint', { method: 'POST' });
    assert.equal((await restarted('diff-summary?mode=checkpoint')).totals.filesChanged, 0);
    await restarted('checkpoint', { method: 'DELETE' });
    assert.equal((await restarted('diff-summary?mode=checkpoint')).checkpoint.createdAt, null);
  });

  test('keeps linked worktrees on the same branch independent', async () => {
    const linked = join(storage, 'linked');
    const branch = git('branch', '--show-current').trim();
    git('worktree', 'add', '--force', '-q', linked, branch);
    const primary = client();
    const secondary = client(createApp(linked, 'test-token'));
    await writeFile(join(root, 'mod.txt'), 'primary baseline\n');
    await primary('checkpoint', { method: 'POST' });
    assert.equal((await secondary('diff-summary?mode=checkpoint')).checkpoint.createdAt, null);
    await writeFile(join(linked, 'mod.txt'), 'linked baseline\n');
    await secondary('checkpoint', { method: 'POST' });
    await writeFile(join(linked, 'mod.txt'), 'linked edit\n');
    const linkedPatch = await secondary('diff-patch?mode=checkpoint&path=mod.txt');
    assert.match(linkedPatch.patch, /-linked baseline\n\+linked edit/);
    assert.equal((await primary('diff-summary?mode=checkpoint')).totals.filesChanged, 0);
  });

  test('isolates checkpoints by branch and recovers when snapshot objects are missing', async () => {
    const api = client();
    const branch = git('branch', '--show-current').trim();
    await writeFile(join(root, 'local.txt'), 'baseline\n');
    const saved = await api('checkpoint', { method: 'POST' });
    git('switch', '-qc', 'other');
    assert.deepEqual((await api('diff-summary?mode=checkpoint')).checkpoint, { createdAt: null, unavailable: false });
    await api('checkpoint', { method: 'POST' });
    git('switch', '-q', branch);
    assert.equal((await api('diff-summary?mode=checkpoint')).checkpoint.createdAt, saved.createdAt);

    const stores = join(storage, 'local-diff/checkpoints');
    for (const scope of await readdir(stores)) {
      for (const child of await readdir(join(stores, scope), { withFileTypes: true })) {
        if (child.isDirectory()) await rm(join(stores, scope, child.name), { recursive: true });
      }
    }
    const broken = await api('diff-summary?mode=checkpoint');
    assert.deepEqual(broken.checkpoint, { createdAt: null, unavailable: true });
    assert.equal(broken.totals.filesChanged, 0);
    await api('checkpoint', { method: 'POST' });
    assert.equal((await api('diff-summary?mode=checkpoint')).checkpoint.unavailable, false);
  });
});
