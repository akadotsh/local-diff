import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("palette picker offers palettes without repository files or loading UI", () => {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import assert from 'node:assert/strict';
    import { build } from 'esbuild';
    import { createRequire } from 'node:module';
    const require = createRequire(process.cwd() + '/package.json');
    const React = require('react');
    const { renderToStaticMarkup } = require('react-dom/server');
    const result = await build({
      entryPoints: ['src/web/QuickSwitcher.tsx'], bundle: true, packages: 'external',
      platform: 'node', format: 'cjs', write: false,
      plugins: [{ name: 'omit-layout', setup(build) {
        build.onLoad({ filter: /[/]styles[.]ts$/ }, () => ({ contents: 'export const styles = {};', loader: 'js' }));
      } }],
    });
    const module = { exports: {} };
    new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, module, module.exports);
    const html = renderToStaticMarkup(React.createElement(module.exports.QuickSwitcher, {
      mode: 'palettes', token: '', repoRevision: 0, changedFiles: ['unrelated.ts'],
      commands: [{ label: 'Rosé Pine', shortcut: 'Current', run() {} }], onFile() {}, onClose() {},
    }));
    assert.match(html, /aria-label="Choose color palette"/);
    assert.match(html, /aria-label="Find a color palette"/);
    assert.match(html, /role="option" aria-label="Rosé Pine"/);
    assert.match(html, /Current/);
    assert.match(html, /Apply palette/);
    assert.ok(!html.includes('unrelated.ts'));
    assert.ok(!html.includes('Loading repository'));
  `], { encoding: "utf8", timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
});
