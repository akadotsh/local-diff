import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('staging preserves unchanged row and diff props and keeps pending state in the file header', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { readFile } from 'node:fs/promises';
    import { build } from 'esbuild';
    import { createRequire } from 'node:module';
    const require = createRequire(process.cwd() + '/package.json');
    const React = require('react');
    const noop = () => {};
    globalThis.document = { querySelector: () => null };
    globalThis.localStorage = { getItem: () => null };
    globalThis.matchMedia = () => ({ matches: false });
    const patch = ['first.ts', 'second.ts'].map(name =>
      'diff --git a/' + name + ' b/' + name + '\\n--- a/' + name + '\\n+++ b/' + name + '\\n@@ -1 +1 @@\\n-before\\n+after\\n'
    ).join('');
    globalThis.testSnapshot = { patch, root: '/repo', statuses: { 'first.ts': ' M', 'second.ts': ' M' } };
    const bundled = await build({
      entryPoints: ['src/web/main.tsx'], bundle: true, packages: 'external',
      platform: 'node', format: 'cjs', write: false, logLevel: 'silent',
      define: { 'import.meta.url': JSON.stringify('file://' + process.cwd() + '/src/web/main.tsx') },
      plugins: [{ name: 'render-harness', setup(build) {
        build.onLoad({ filter: /[/]main[.]tsx$/ }, async ({ path }) => ({
          contents: (await readFile(path, 'utf8'))
            .replace('const [data, setData] = useState<any>();', 'const [data, setData] = useState<any>(globalThis.testSnapshot);')
            .replace(/createRoot\\(document[\\s\\S]*$/, 'export { App, FileChangeRow, FileDiffArticle, FileStageActions };'), loader: 'tsx',
        }));
        build.onLoad({ filter: /[/]styles[.]ts$/ }, () => ({ contents: 'export const styles = {};', loader: 'js' }));
        build.onLoad({ filter: /[.]css$/ }, () => ({ contents: '', loader: 'js' }));
        build.onResolve({ filter: /^@pierre\\/diffs/ }, () => ({ path: 'diffs', namespace: 'stub' }));
        build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents:
          'export const File = () => null; export const FileDiff = () => null; export class VirtualizedFileDiff {} export default class Worker {} export const Virtualizer = () => null; export const WorkerPoolContextProvider = () => null; export const useVirtualizer = () => undefined; export const useWorkerPool = () => undefined; export const DEFAULT_VIRTUAL_FILE_METRICS = {};'
        }));
      } }], loader: { '.svg': 'text' },
    });
    const module = { exports: {} };
    new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(require, module, module.exports);
    const { App, FileChangeRow, FileDiffArticle, FileStageActions } = module.exports;
    assert.equal(FileChangeRow.$$typeof, Symbol.for('react.memo'));

    // Keep hook values across shallow renders so React.memo's prop contract can be checked without a DOM.
    function renderer(component) {
      const slots = [];
      let cursor;
      const memo = (factory, deps) => {
        const i = cursor++;
        if (!slots[i] || deps.some((value, index) => !Object.is(value, slots[i].deps[index]))) {
          slots[i] = { value: factory(), deps };
        }
        return slots[i].value;
      };
      const dispatcher = {
        useState(initial) {
          const i = cursor++;
          if (!slots[i]) {
            slots[i] = { value: typeof initial === 'function' ? initial() : initial };
            slots[i].set = value => { slots[i].value = typeof value === 'function' ? value(slots[i].value) : value; };
          }
          return [slots[i].value, slots[i].set];
        },
        useRef: initial => memo(() => ({ current: initial }), []),
        useMemo: memo,
        useCallback: (callback, deps) => memo(() => callback, deps),
        useEffect: noop, useLayoutEffect: noop,
      };
      return props => {
        cursor = 0;
        const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
        const previous = internals.ReactCurrentDispatcher.current;
        internals.ReactCurrentDispatcher.current = dispatcher;
        try { return component(props); }
        finally { internals.ReactCurrentDispatcher.current = previous; }
      };
    }
    function elements(tree, predicate) {
      if (Array.isArray(tree)) return tree.flatMap(child => elements(child, predicate));
      if (!React.isValidElement(tree)) return [];
      return [...(predicate(tree) ? [tree] : []), ...elements(tree.props.children, predicate)];
    }
    const renderApp = renderer(App);
    const before = renderApp();
    const rowsBefore = elements(before, node => node.type === FileChangeRow);
    const diffsBefore = elements(before, node => node.type === FileDiffArticle);
    assert.equal(rowsBefore.length, 2);
    assert.equal(diffsBefore.length, 2);
    assert.equal(rowsBefore[1].key, 'second.ts');
    const renderRow = renderer(FileChangeRow.type);
    const rowBefore = renderRow(rowsBefore[0].props);
    assert.equal(elements(rowBefore, node => node.props['data-action']).length, 0);
    const renderArticle = renderer(FileDiffArticle.type);
    const unloaded = renderArticle({ ...diffsBefore[0].props, patch: undefined });
    assert.equal(elements(unloaded, node => node.props.label === 'Loading first.ts').length, 0);
    const articleBefore = renderArticle(diffsBefore[0].props);
    const patchView = elements(articleBefore, node => node.props.renderHeaderMetadata)[0];
    assert.equal(elements(patchView.props.renderHeaderFilenameSuffix(), node => node.type === FileStageActions).length, 0);
    const header = patchView.props.renderHeaderMetadata();
    const actions = elements(header, node => node.type === FileStageActions)[0];
    assert.equal(actions.props.name, 'first.ts');
    const collapsed = renderArticle({ ...diffsBefore[0].props, isViewed: true });
    assert.equal(elements(collapsed, node => node.type === FileStageActions).length, 1);
    const renderActions = renderer(FileStageActions);
    const actionsBefore = renderActions(actions.props);
    let finishStage;
    let stageCalls = 0;
    globalThis.fetch = async url => {
      if (url === '/api/stage') {
        stageCalls++;
        await new Promise(resolve => { finishStage = resolve; });
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return { ok: true, json: async () => ({ ...globalThis.testSnapshot, statuses: { 'first.ts': 'M ', 'second.ts': ' M' } }) };
    };
    const stageButton = elements(actionsBefore, node => node.props['data-action'] === 'stage')[0];
    stageButton.props.onClick();
    stageButton.props.onClick();
    await Promise.resolve();
    assert.equal(stageCalls, 1);
    assert.equal(elements(renderActions(actions.props), node => node.props['data-action'] === 'stage')[0].props.disabled, true);
    const during = elements(renderApp(), node => node.type === FileChangeRow);
    during.forEach((row, i) => assert.deepEqual(row.props, rowsBefore[i].props));
    finishStage();
    await new Promise(resolve => setImmediate(resolve));
    const after = renderApp();
    const rowsAfter = elements(after, node => node.type === FileChangeRow);
    const diffsAfter = elements(after, node => node.type === FileDiffArticle);
    assert.equal(diffsAfter[0].props.gitStatus, 'M ');
    assert.deepEqual(rowsAfter[0].props, rowsBefore[0].props);
    assert.deepEqual(rowsAfter[1].props, rowsBefore[1].props);
    assert.deepEqual(diffsAfter[1].props, diffsBefore[1].props);
    assert.equal(elements(renderActions({ ...actions.props, gitStatus: 'M ' }), node => node.props['data-action'] === 'unstage')[0].props.disabled, false);
    assert.equal(elements(renderRow(rowsAfter[0].props), node => node.type === 'a')[0].props.href, '#f-first.ts');

    rowsAfter[1].props.onNavigate({ metaKey: true }, 'second.ts');
    const beforeRemoval = renderApp();
    const remainingRow = elements(beforeRemoval, node => node.type === FileChangeRow)[1];
    const remainingDiff = elements(beforeRemoval, node => node.type === FileDiffArticle)[1];
    assert.equal(remainingDiff, diffsAfter[1], 'changing only the active file reuses the diff list');
    globalThis.testSnapshot = { ...globalThis.testSnapshot, patch: patch.slice(patch.indexOf('diff --git a/second.ts')) };
    const firstRequest = diffsAfter[0].props.onStage('first.ts', 'stage');
    const queuedRequest = diffsAfter[1].props.onStage('second.ts', 'stage');
    await Promise.resolve();
    assert.equal(stageCalls, 2);
    finishStage();
    await firstRequest;
    await Promise.resolve();
    assert.equal(stageCalls, 3);
    const afterRemoval = renderApp();
    assert.deepEqual(elements(afterRemoval, node => node.type === FileChangeRow)[0].props, remainingRow.props);
    assert.deepEqual(elements(afterRemoval, node => node.type === FileDiffArticle)[0].props, remainingDiff.props);
    finishStage();
    await queuedRequest;
  `], { encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
});
