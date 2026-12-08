import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('development modules apply layout styles immediately while production extracts CSS', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { readFile } from 'node:fs/promises';
    import { resolveConfig } from 'vite';
    const source = await readFile('src/web/styles.ts', 'utf8');
    for (const command of ['serve', 'build']) {
      const config = await resolveConfig({}, command);
      const plugin = config.plugins.find(plugin => plugin.name === '@stylexjs/unplugin');
      const transform = typeof plugin.transform === 'function' ? plugin.transform : plugin.transform.handler;
      const result = await transform.call({ meta: { watchMode: false } }, source, process.cwd() + '/src/web/styles.ts');
      assert.equal(result.code.includes('@stylexjs/stylex/lib/stylex-inject'), command === 'serve');
      if (command === 'serve') assert.ok(result.code.includes('.x78zum5{display:flex}'));
    }
  `], { encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
});
