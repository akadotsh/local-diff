import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { createApp } from '../src/server.js';

test('browser, headless, and discovered Rex launches reuse the viewer', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'local-diff-browser-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = await realpath(directory);
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
  // Supply an existing viewer on an ephemeral port so tests never collide with active sessions or leak daemons.
  let viewerSession: string | null = null;
  const server = createServer((request, response) => {
    if (request.url === '/api/status') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ app: 'local-diff', root, session: viewerSession }));
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  try {
    await new Promise<void>((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  } catch (error) {
    if (['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code || '')) {
      t.skip('loopback binding is restricted in this environment');
      return;
    }
    throw error;
  }
  t.after(() => new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done())));
  const port = (server.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${port}`;
  try {
    await fetch(`${url}/api/status`);
  } catch (error) {
    const code = ((error as { cause?: NodeJS.ErrnoException })?.cause?.code) || (error as NodeJS.ErrnoException).code || '';
    if (['EPERM', 'EACCES'].includes(code)) {
      t.skip('loopback connections are restricted in this environment');
      return;
    }
    throw error;
  }
  const calls = join(root, 'opened');
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32.exe' : 'xdg-open';
  await writeFile(join(root, opener), `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(2)));\n`, { mode: 0o755 });
  await writeFile(join(root, 'rex'), `#!${process.execPath}\nprocess.exit(99);\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${root}:${process.env.PATH}`, LOCAL_DIFF_PORT: String(port), REX_SESSION: '', REX_BLOCK: '' };
  const cli = resolve('dist-node/cli.js');
  const run = promisify(execFile);
  // Also verify symlinked directory paths (directory before realpath) match the canonical server root.
  const headless = await run(process.execPath, [cli, '--cwd', directory, '--no-open'], { cwd: tmpdir(), env, timeout: 10_000 });
  assert.match(headless.stdout, new RegExp(`Local Diff: http://127\\.0\\.0\\.1:${port}`));
  await assert.rejects(readFile(calls), { code: 'ENOENT' });
  const browser = await run(process.execPath, [cli], { cwd: root, env, timeout: 10_000 });
  assert.match(browser.stdout, /Local Diff:/);
  assert.ok(JSON.parse(await readFile(calls, 'utf8')).includes(url));
  // --no-open overrides even an inherited, possibly unrelated Rex context.
  await rm(calls);
  await run(process.execPath, [cli, '--no-open'], { cwd: root, env: { ...env, REX_SESSION: 'wrong-session', REX_BLOCK: 'wrong-pane' }, timeout: 10_000 });
  await assert.rejects(readFile(calls), { code: 'ENOENT' });
  await run(process.execPath, [cli, '--web'], {
    cwd: root, env: { ...env, REX_SESSION: 'wrong-session', REX_BLOCK: 'wrong-pane' }, timeout: 10_000,
  });
  assert.ok(JSON.parse(await readFile(calls, 'utf8')).includes(url));
  // A failing opener still leaves a usable URL and a successful CLI exit.
  await writeFile(join(root, opener), `#!${process.execPath}\nprocess.exit(1);\n`, { mode: 0o755 });
  const failed = await run(process.execPath, [cli], { cwd: root, env, timeout: 10_000 });
  assert.match(failed.stdout, /Local Diff:/);
  assert.match(failed.stderr, new RegExp(`Open http://127\\.0\\.0\\.1:${port} manually`));
  // The launch command owns discovery; the agent does not need separate rex/ps approvals.
  viewerSession = 'session:discovered';
  await rm(calls, { force: true });
  const rexCalls = join(root, 'rex-launch');
  await writeFile(join(root, 'ps'), `#!${process.execPath}\nconsole.log(process.ppid + ' 900001\\n900001 1');\n`, { mode: 0o755 });
  await writeFile(join(root, 'rex'), `#!${process.execPath}
import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === '--autostart=false') console.log(JSON.stringify({sessions:[{session_id:'session:discovered'}]}));
else if (args[0] === 'block' && args[1] === 'ls') console.log(JSON.stringify({blocks:[{block_id:'block:agent',creator_name:'com.superlogical.terminal'}]}));
else if (args[0] === 'block' && args[1] === 'call') console.log(JSON.stringify({foreground:{pid:900001}}));
else if (args[0] === 'run') writeFileSync(${JSON.stringify(rexCalls)}, JSON.stringify(args));
else process.exit(1);
`, { mode: 0o755 });
  const terminal = await run(process.execPath, [cli, '--rex'], {
    cwd: root, env: { ...env, REX_SESSION: 'wrong-session', REX_BLOCK: 'wrong-pane' }, timeout: 10_000,
  });
  assert.match(terminal.stdout, /Local Diff:/);
  const launchArgs: string[] = JSON.parse(await readFile(rexCalls, 'utf8'));
  assert.equal(launchArgs[launchArgs.indexOf('--session') + 1], 'session:discovered');
  assert.equal(launchArgs[launchArgs.indexOf('--block') + 1], 'block:agent');
  await assert.rejects(readFile(calls), { code: 'ENOENT' });
  await writeFile(join(root, 'ps'), `#!${process.execPath}\nconsole.log(process.ppid + ' 900001 node\\n900001 900002 /codex/app-server-daemon/bin/codex\\n900002 1 codex');\n`, { mode: 0o755 });
  const shared = await run(process.execPath, [cli, '--rex'], { cwd: root, env, timeout: 10_000 });
  assert.match(shared.stdout, /new Rex tab/);
  const tabArgs: string[] = JSON.parse(await readFile(rexCalls, 'utf8'));
  assert.equal(tabArgs[tabArgs.indexOf('--session') + 1], 'session:discovered');
  assert.ok(!tabArgs.includes('--block'));
  assert.ok(!tabArgs.some(arg => arg.startsWith('--split=')));
  await assert.rejects(readFile(calls), { code: 'ENOENT' });
});

test('agent targets are optional outside Rex', async () => {
  const previous = process.env.REX_SESSION;
  delete process.env.REX_SESSION;
  try {
    const app = createApp(tmpdir(), 'token', join(tmpdir(), 'unused-review.json'), new Set(), () => { throw new Error('Rex must not run'); });
    assert.equal((await app(new Request('http://localhost/api/targets'))).status, 403);
    const response = await app(new Request('http://localhost/api/targets', { headers: { 'x-review-token': 'token' } }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { blocks: [] });
  } finally {
    if (previous !== undefined) process.env.REX_SESSION = previous;
  }
});
