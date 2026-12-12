import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("loading indicators announce their purpose and hide decorative placeholders", () => {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import assert from 'node:assert/strict';
    import { buildSync } from 'esbuild';
    import { createRequire } from 'node:module';
    const require = createRequire(process.cwd() + '/package.json');
    const React = require('react');
    const { renderToStaticMarkup } = require('react-dom/server');
    const source = buildSync({ entryPoints: ['src/web/LoadingStatus.tsx'], bundle: true, packages: 'external', platform: 'node', format: 'cjs', write: false }).outputFiles[0].text;
    const module = { exports: {} };
    new Function('require', 'module', 'exports', source)(require, module, module.exports);
    const { LoadingStatus } = module.exports;
    for (const tree of [false, true]) {
      const html = renderToStaticMarkup(React.createElement(LoadingStatus, { label: 'Loading repository files', tree }));
      assert.match(html, /role="status"/);
      assert.match(html, /loading-sr-only">Loading repository files/);
      assert.match(html, /aria-hidden="true"/);
      assert.equal(html.includes('loading-tree-rows'), tree);
      assert.equal(html.includes('loading-spinner'), !tree);
    }
  `], { encoding: "utf8", timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
});
