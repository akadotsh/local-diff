import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverRexTarget } from '../src/rexTarget.js';

function fixture(pids: Record<string, number>, parents = '100 90\n90 80\n80 1') {
  return async (name: string, args: string[]) => {
    if (name === 'ps') return parents;
    if (args.includes('ls') && !args.includes('block')) return JSON.stringify({ sessions: [{ session_id: 'session:test' }] });
    assert.ok(args.includes('session:test'), 'every pane command has an explicit session');
    if (args[1] === 'ls') return JSON.stringify({ blocks: Object.keys(pids).map(block_id => ({ block_id, creator_name: 'com.superlogical.terminal' })) });
    const block = args[args.indexOf('-b') + 1];
    assert.ok(block, 'process inspection has an explicit pane');
    if (pids[block] === -1) throw new Error('pane exited');
    return JSON.stringify({ foreground: { pid: pids[block] } });
  };
}

test('finds the nearest parent process pane instead of another agent in the same repository', async () => {
  assert.deepEqual(await discoverRexTarget(fixture({ unrelated: 200, outer: 80, agent: 90 }), 100), { session: 'session:test', block: 'agent' });
  assert.deepEqual(await discoverRexTarget(fixture({ foreground: 100 }), 100), { session: 'session:test', block: 'foreground' });
});

test('does not guess on missing or ambiguous process matches and ignores closed panes', async () => {
  assert.deepEqual(await discoverRexTarget(fixture({ unrelated: 200 }), 100), { session: 'session:test' });
  assert.equal(await discoverRexTarget(fixture({ first: 90, second: 90 }), 100), undefined);
  assert.deepEqual(await discoverRexTarget(fixture({ closed: -1, agent: 90 }), 100), { session: 'session:test', block: 'agent' });
  assert.deepEqual(await discoverRexTarget(fixture({ agent: 90 }, '100 90\n90 100'), 100), { session: 'session:test', block: 'agent' });
});

test('uses a new tab instead of a shared daemon’s originating agent pane', async () => {
  assert.deepEqual(await discoverRexTarget(fixture({ wrongAgent: 80 }, '100 90 local-diff\n90 80 /codex/app-server-daemon/bin/codex\n80 1 codex'), 100), { session: 'session:test' });
});

test('does not choose between multiple sessions when the pane is unknown', async () => {
  const run = fixture({ unrelated: 200 });
  assert.equal(await discoverRexTarget(async (name, args) => {
    if (name === 'rex' && args[0] === '--autostart=false') return JSON.stringify({ sessions: [{ session_id: 'session:test' }, { session_id: 'session:other' }] });
    return run(name, args.map(arg => arg === 'session:other' ? 'session:test' : arg));
  }, 100), undefined);
});

test('surfaces blocked process inspection instead of choosing an arbitrary pane', async () => {
  await assert.rejects(discoverRexTarget(async () => { throw new Error('EPERM'); }, 100), /EPERM/);
});
