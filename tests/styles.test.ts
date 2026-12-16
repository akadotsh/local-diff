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

test('right sidebar resize handle replaces StyleX left offset with right offset', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { readFile } from 'node:fs/promises';
    import { createRequire } from 'node:module';
    import { build } from 'esbuild';
    import { resolveConfig } from 'vite';
    const require = createRequire(process.cwd() + '/package.json');
    const React = require('react');
    globalThis.localStorage = { getItem: () => null, setItem: () => {} };
    const config = await resolveConfig({}, 'serve');
    const plugin = config.plugins.find(plugin => plugin.name === '@stylexjs/unplugin');
    const transform = typeof plugin.transform === 'function' ? plugin.transform : plugin.transform.handler;
    const injected = [];
    const bundled = await build({
      entryPoints: ['src/web/SidebarResize.tsx'],
      bundle: true,
      packages: 'external',
      platform: 'node',
      format: 'cjs',
      write: false,
      logLevel: 'silent',
      plugins: [{
        name: 'stylex-test',
        setup(b) {
          b.onResolve({ filter: /^@stylexjs\\/stylex\\/lib\\/stylex-inject$/ }, () => ({ path: 'inject', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: 'module.exports = (arg) => { globalThis.__injected.push(typeof arg === "string" ? arg : arg.ltr); };',
            loader: 'js',
          }));
          b.onLoad({ filter: /src\\/web\\/(styles\\.ts|SidebarResize\\.tsx)$/ }, async ({ path }) => {
            const raw = await readFile(path, 'utf8');
            const out = await transform.call({ meta: { watchMode: false } }, raw, path);
            return { contents: out ? out.code : raw, loader: path.endsWith('.tsx') ? 'tsx' : 'ts' };
          });
        },
      }],
    });
    globalThis.__injected = injected;
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(require, mod, mod.exports);
    const { SidebarResize } = mod.exports;
    const renderClassList = props => {
      const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
      const previous = internals.ReactCurrentDispatcher.current;
      internals.ReactCurrentDispatcher.current = {
        useRef: initial => ({ current: initial }),
        useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
        useLayoutEffect: () => {},
      };
      try {
        return SidebarResize(props).props.className.split(/\\s+/);
      } finally {
        internals.ReactCurrentDispatcher.current = previous;
      }
    };
    const findClass = snippet => {
      const rule = injected.find(css => css.includes(snippet));
      assert.ok(rule, 'missing CSS rule containing ' + snippet);
      const match = rule.match(/\\.([A-Za-z0-9_-]+)/);
      assert.ok(match, 'missing class selector in ' + rule);
      return match[1];
    };
    const leftOffsetClass = findClass('{left:calc(var(--sidebar-width) - 4px)}');
    const leftAutoClass = findClass('{left:auto}');
    const rightOffsetClass = findClass('{right:calc(var(--sidebar-width) - 4px)}');
    const leftClasses = renderClassList({ side: 'left' });
    const rightClasses = renderClassList({ side: 'right' });
    assert.ok(leftClasses.includes(leftOffsetClass));
    assert.ok(!leftClasses.includes(rightOffsetClass));
    assert.ok(rightClasses.includes(leftAutoClass));
    assert.ok(rightClasses.includes(rightOffsetClass));
    assert.ok(!rightClasses.includes(leftOffsetClass));
  `], { encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
});
