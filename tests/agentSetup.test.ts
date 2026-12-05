import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { setupAgents } from '../src/agentSetup.js';

test('agent setup previews without writing, installs skills, preserves existing instructions, and supports --force', async t => {
  const home = await mkdtemp(join(tmpdir(), 'local-diff-agents-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(join(home, '.claude'));
  await mkdir(join(home, '.cursor'));
  await mkdir(join(home, '.gemini'));
  const shared = join(home, '.agents/skills/local-diff/SKILL.md');
  await setupAgents(true, home, resolve('.'));
  await assert.rejects(access(shared), { code: 'ENOENT' });
  await setupAgents(false, home, resolve('.'));
  const expected = await readFile(resolve('skills/local-diff/SKILL.md'), 'utf8');
  for (const folder of ['.agents', '.claude', '.cursor', '.gemini']) {
    assert.equal(await readFile(join(home, folder, 'skills/local-diff/SKILL.md'), 'utf8'), expected);
  }
  await writeFile(shared, 'Personal instructions');
  await setupAgents(false, home, resolve('.'));
  assert.equal(await readFile(shared, 'utf8'), 'Personal instructions');
  await setupAgents({ dryRun: true, force: true }, home, resolve('.'));
  assert.equal(await readFile(shared, 'utf8'), 'Personal instructions');
  await setupAgents({ force: true }, home, resolve('.'));
  assert.equal(await readFile(shared, 'utf8'), expected);
});

test('agent setup runs outside Git and rejects unknown setup flags', async t => {
  const home = await mkdtemp(join(tmpdir(), 'local-diff-agents-cli-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home };
  const args = [resolve('dist-node/cli.js'), 'agent', 'setup'];
  const preview = spawnSync(process.execPath, [...args, '--dry-run'], { cwd: tmpdir(), encoding: 'utf8', env });
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /local-diff[/\\]SKILL.md/);
  const forced = spawnSync(process.execPath, [...args, '--force'], { cwd: tmpdir(), encoding: 'utf8', env });
  assert.equal(forced.status, 0, forced.stderr);
  assert.match(forced.stdout, /Installed:/);
  const invalid = spawnSync(process.execPath, [...args, '--unknown'], { encoding: 'utf8', env });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Usage: local-diff agent setup/);
});

test('launch without pane context still validates the repository', () => {
  const result = spawnSync(process.execPath, [resolve('dist-node/cli.js')], {
    cwd: tmpdir(), encoding: 'utf8', env: { ...process.env, REX_SESSION: '', REX_BLOCK: '' },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Run inside a Git repository/);
});
