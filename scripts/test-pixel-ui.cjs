// Runs the production Pixel host, with keyboard input sent through its Rex pane.
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');
const run = promisify(execFile);
const delay = () => new Promise(resolve => setTimeout(resolve, 100));

async function wait(check, label, attempts = 200) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (await check()) return;
    await delay();
  }
  throw new Error('Timed out: ' + label);
}

async function checkViewer() {
  const { app, webContents } = require('electron');
  const [, , url, host, scratch] = process.argv;
  const passed = [];
  let page;
  try {
    await import(pathToFileURL(host).href);
    await wait(() => {
      page = webContents.getAllWebContents().find(contents => contents.getURL() === new URL(url).href);
      return page;
    }, 'Pixel WebView');
    let nativeCursor = '';
    page.on('cursor-changed', (_event, type) => { nativeCursor = type; });
    const evaluate = async code => {
      try { return await page.executeJavaScript(code); }
      catch (error) { throw new Error(code + '\n' + error.message); }
    };
    const expect = (code, label) => wait(() => evaluate(code), label);
    await expect('document.querySelector("article diffs-container")?.shadowRoot?.querySelector("[data-line]") != null', 'diff rendered');
    await expect('innerWidth > 0 && innerHeight > 0', 'nonzero Pixel viewport');
    await expect(`document.querySelector('.repository-name')?.textContent.trim() === 'repo'`, 'header names the repository');
    await expect(`document.querySelector('.repository-branch')?.getAttribute('aria-label').startsWith('Branch: ')`, 'header identifies the branch');
    await expect(`['.header-search', '.scope-select-trigger'].every(selector => getComputedStyle(document.querySelector(selector)).backgroundColor === 'rgba(0, 0, 0, 0)')`, 'header actions have quiet resting surfaces');
    await evaluate(`window.testKeys = []; window.addEventListener('keydown', event => window.testKeys.push({key:event.key,ctrl:event.ctrlKey,meta:event.metaKey,shift:event.shiftKey}), true)`);
    const identity = JSON.parse(await fs.readFile(join(scratch, 'pane.json'), 'utf8'));
    for (const [columns, rows, cell_width_px, cell_height_px] of [[120, 40, 8, 16], [60, 20, 16, 32]]) {
      await run('rex', ['block', 'call', '-s', identity.session, '-b', identity.block, 'resize', JSON.stringify({ columns, rows, cell_width_px, cell_height_px })]);
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.equal(page.getZoomFactor(), 1, 'terminal cell resizing must not magnify the viewer');
    }
    await fs.writeFile(join(scratch, 'pixel-scale.png'), (await page.capturePage()).toPNG());
    passed.push('stable page zoom across terminal cell sizes');
    const key = async (...keys) => {
      await run('rex', ['send-key', '-s', identity.session, '-b', identity.block, ...keys]);
    };
    const diff = 'document.querySelector("article diffs-container").shadowRoot';
    const scroller = 'document.querySelector(".diff-content .code-scroll")';
    const hasLine = line => `${diff}.querySelector('[data-line="${line}"]') != null`;
    await expect(hasLine(4), 'first hunk visible');
    assert.equal(await evaluate(hasLine(800)), false, 'offscreen lines are virtualized');
    const wheelPoint = await evaluate(`(() => {
      const rect = ${scroller}.getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
    })()`);
    const wheel = deltaY => page.sendInputEvent({
      type: 'mouseWheel', ...wheelPoint, deltaX: 0, deltaY, wheelTicksY: deltaY / 40,
      hasPreciseScrollingDeltas: true, canScroll: true,
    });
    wheel(-40);
    await expect(`${scroller}.scrollTop === 60`, 'terminal wheel travels 50% farther');
    wheel(2);
    await expect(`${scroller}.scrollTop === 58`, 'fine adjustment stays precise');
    await evaluate(`${scroller}.scrollTop = 0`);
    passed.push('accelerated terminal scrolling and precise small adjustments');
    await key('j');
    await expect(`${scroller}.scrollTop > 4`, 'next hunk scrolls within a file');
    await evaluate(`${scroller}.scrollTop = 0`);
    await expect(`!${diff}.querySelector('[data-line="8"]')`, 'unchanged context initially hidden');
    await evaluate(`${diff}.querySelector('[data-expand-button]').click()`);
    await expect(hasLine(8), 'expanded context loaded');
    const point = await evaluate(`(() => {
      const rect = ${diff}.querySelector('[data-column-number="4"]').getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
    })()`);
    page.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point });
    page.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point });
    await expect('document.querySelector(".inline-composer textarea") != null', 'gutter selection opens composer');
    await evaluate('document.querySelector(".composer-close").click()');
    await evaluate(`${scroller}.scrollTop = ${scroller}.scrollHeight`);
    await expect(hasLine(800), 'last line rendered on scroll');
    await evaluate(`${scroller}.scrollTop = 0`);
    await expect(hasLine(4), 'first hunk restored');
    passed.push('virtualized scrolling, hunk navigation, context expansion and gutter selection');
    const query = async text => {
      await evaluate(`document.querySelector('.quick-switcher input').focus()`);
      if (/^[a-z]+$/.test(text)) await key(...text);
      else await page.insertText(text);
      await expect(`document.querySelector('.quick-switcher input').value === ${JSON.stringify(text)}`, 'typed query');
    };
    const openPicker = async shortcut => {
      await key(shortcut);
      await expect('document.querySelector(".quick-switcher[open] input") === document.activeElement', shortcut + ' opens focused picker');
    };
    const openFile = async (name, path = name) => {
      await openPicker('ctrl+p');
      await query(name);
      await expect(`document.querySelector('.quick-result[aria-selected=true]')?.getAttribute('aria-label') === ${JSON.stringify(path)}`, 'matching file result');
      await key('enter');
      await expect('!document.querySelector(".quick-switcher")', 'picker closes');
    };
    const command = async label => {
      await openPicker('ctrl+shift+p');
      await query(label);
      await expect(`document.querySelector('.quick-result[aria-selected=true]')?.getAttribute('aria-label') === ${JSON.stringify(label)}`, 'matching command result');
      await key('enter');
      await expect('!document.querySelector(".quick-switcher")', 'command executes');
    };
    await evaluate(`document.querySelector('button[aria-label="Go to file"]').focus()`);
    await openPicker('super+p');
    await query('button');
    await key('super+a');
    await expect(`(() => { const input = document.querySelector('.quick-switcher input'); return input.selectionStart === 0 && input.selectionEnd === input.value.length; })()`, 'Cmd+A selects the entire file search query');
    await page.insertText('review');
    await expect(`document.querySelector('.quick-switcher input').value === 'review'`, 'typing replaces the selected query');
    passed.push('Cmd+A selects the file search query and typing replaces it');
    await expect(`(() => { const rect = document.querySelector('.quick-switcher').getBoundingClientRect(); return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight; })()`, 'picker fits viewport');
    await key('escape');
    await expect('document.activeElement?.getAttribute("aria-label") === "Go to file"', 'Escape restores focus');
    await expect('!document.querySelector(".quick-switcher")', 'Escape unmounts picker');
    for (const tag of ['input', 'textarea']) {
      await evaluate(`(() => { const input = document.createElement('${tag}'); input.id = 'native-edit-check'; input.value = 'native editing'; document.body.append(input); input.focus(); })()`);
      await key('super+a');
      await expect(`(() => { const input = document.getElementById('native-edit-check'); return input.selectionStart === 0 && input.selectionEnd === input.value.length; })()`, 'native Cmd+A in plain ' + tag);
      await page.insertText('replacement');
      await expect(`document.getElementById('native-edit-check').value === 'replacement'`, 'native replacement in ' + tag);
      await key('super+z');
      await expect(`document.getElementById('native-edit-check').value === 'native editing'`, 'native undo in ' + tag);
      await evaluate(`document.getElementById('native-edit-check').remove()`);
    }
    passed.push('native select-all, replacement and undo in ordinary inputs and textareas without app handlers');
    passed.push('Cmd+P through Rex/Pixel, viewport fit, Escape and focus restoration');
    await evaluate(`document.activeElement?.blur()`);
    await key('t');
    await expect('document.querySelector(".quick-switcher[open] input") === document.activeElement', 't opens file picker');
    await key('escape');
    await expect('!document.querySelector(".quick-switcher")', 't picker dismissed');
    await key('ctrl+k');
    await expect('document.querySelector(".quick-switcher[open]")?.getAttribute("aria-label") === "Command palette"', 'Ctrl+K opens command palette');
    await key('escape');
    await expect('!document.querySelector(".quick-switcher")', 'Ctrl+K palette dismissed');
    passed.push('t and Ctrl+K fallbacks that terminals do not intercept');
    await openPicker('ctrl+p');
    await query('missing-file');
    await expect('document.querySelector(".quick-switcher [role=status]")?.textContent === "No matches."', 'no matches');
    await key('escape');
    await expect('!document.querySelector(".quick-switcher")', 'empty results dismissed');
    await openFile('scbtn', 'src/components/Button.tsx');
    await expect('document.querySelector(".source-content diffs-container")?.shadowRoot?.textContent.includes("Source preview") === true', 'lazy Explorer source preview');
    passed.push('Ctrl+P, fuzzy file search, empty results, lazy Explorer opening');
    await openFile('empty.ts');
    await expect('document.querySelector(".source-empty") != null', 'empty file');
    await key('ctrl+shift+tab');
    await expect('document.querySelector(".explorer-tab-select[aria-current=page]")?.textContent === "Button.tsx"', 'previous tab');
    await key('ctrl+tab');
    await expect('document.querySelector(".explorer-tab-select[aria-current=page]")?.textContent === "empty.ts"', 'next tab');
    await command('Tabs: Close File');
    await expect('document.querySelectorAll(".explorer-tab").length === 1', 'close file command');
    passed.push('Ctrl+Tab / Ctrl+Shift+Tab and close-file command');
    await openPicker('super+shift+p');
    await query('Theme: Light');
    await key('enter');
    await expect('document.documentElement.dataset.theme === "light"', 'light theme command');
    await command('Theme: Dark');
    await expect('document.documentElement.dataset.theme === "dark"', 'dark theme command');
    await command('Settings: Open');
    await expect('document.querySelector(".settings-dialog[open]") != null', 'settings command');
    const settingsStyle = await evaluate(`(() => Object.fromEntries(['.settings-dialog', '.settings-nav', '.theme-choice'].map(selector => { const style = getComputedStyle(document.querySelector(selector)); return [selector, {borderTopWidth: style.borderTopWidth, backgroundColor: style.backgroundColor}]; })))()`);
    assert.deepEqual(settingsStyle, {
      '.settings-dialog': { borderTopWidth: '1px', backgroundColor: 'rgb(34, 34, 37)' },
      '.settings-nav': { borderTopWidth: '0px', backgroundColor: 'rgba(0, 0, 0, 0)' },
      '.theme-choice': { borderTopWidth: '1px', backgroundColor: 'rgba(0, 0, 0, 0)' },
    });
    await expect(`getComputedStyle(document.querySelector('.palette-choice.selected')).borderColor !== getComputedStyle(document.querySelector('.palette-choice:not(.selected)')).borderColor`, 'selected palette has a distinct border');
    await expect(`getComputedStyle(document.querySelector('.settings-nav-item.selected')).backgroundColor !== getComputedStyle(document.querySelector('.settings-nav-item:not(.selected)')).backgroundColor`, 'active settings tab has a distinct surface');
    await evaluate(`document.querySelector('#settings-tab-appearance').focus()`);
    await key('right');
    await expect(`document.activeElement?.id === 'settings-tab-diff' && !document.querySelector('#settings-panel-diff').hidden && document.querySelector('#settings-panel-appearance').hidden`, 'arrow key switches settings tab and focus');
    await expect(`getComputedStyle(document.querySelector('.toggle-card .toggle-thumb')).transform === 'matrix(1, 0, 0, 1, 14, 0)'`, 'enabled switch thumb matches its checked state');
    await evaluate(`document.querySelector('.toggle-card input').focus()`);
    await key('space');
    await expect(`!document.querySelector('.toggle-card input').checked && getComputedStyle(document.querySelector('.toggle-card .toggle-thumb')).transform === 'matrix(1, 0, 0, 1, 0, 0)'`, 'keyboard toggles the switch off visually and functionally');
    await key('space');
    await expect(`document.querySelector('.toggle-card input').checked`, 'restore wrapping');
    await evaluate(`document.querySelector('#settings-tab-diff').focus()`);
    await key('home');
    await expect(`document.activeElement?.id === 'settings-tab-appearance' && !document.querySelector('#settings-panel-appearance').hidden`, 'Home restores appearance tab');
    await evaluate(`document.querySelector('input[name="color-theme"][value="dark"]').focus()`);
    await key('left');
    await expect(`document.documentElement.dataset.theme === 'light'`, 'native radio keys apply light mode');
    await key('right');
    await expect(`document.documentElement.dataset.theme === 'dark'`, 'native radio keys restore dark mode');
    await evaluate(`document.querySelector('#settings-panel-appearance').scrollTop = 10000`);
    await expect(`(() => { const dialog = document.querySelector('.settings-dialog'); const nav = document.querySelector('.settings-nav').getBoundingClientRect(); return dialog.scrollTop === 0 && nav.top > dialog.getBoundingClientRect().top && nav.bottom < dialog.getBoundingClientRect().bottom; })()`, 'settings header and tabs remain visible while content scrolls');
    await evaluate(`document.querySelector('#settings-panel-appearance').scrollTop = 0`);
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    await fs.writeFile(join(scratch, 'pixel-settings.png'), (await page.capturePage()).toPNG());
    await key('escape');
    await expect(`!document.querySelector("dialog[open]") && document.querySelector('.sidebar-settings-trigger').getAttribute('aria-expanded') === 'false'`, 'settings closed');
    await evaluate(`(() => { const trigger = document.querySelector('button[aria-label="Sidebar settings"]'); trigger.focus(); trigger.click(); })()`);
    await expect(`document.querySelector('.settings-dialog').open`, 'settings button opens dialog');
    await key('escape');
    await expect(`!document.querySelector('.settings-dialog').open`, 'settings button dialog closes');
    await expect(`document.activeElement?.getAttribute('aria-label') === 'Sidebar settings'`, 'settings restores focus to its trigger');
    passed.push('Cmd+Shift+P / Ctrl+Shift+P, theme and settings commands');
    await openFile('review.ts');
    await expect('!document.querySelector(".diff-content").hidden && document.querySelector(".source-content").hidden', 'changed file opens diff');
    await command('View: Show Explorer');
    await expect('!document.querySelector(".source-content").hidden', 'return to source viewer');
    assert.equal(await evaluate('document.querySelectorAll(".explorer-tab").length'), 1);
    passed.push('changed-file diff navigation and preserved Explorer tabs');
    await openPicker('ctrl+p');
    await key('down');
    await expect('document.querySelector(".quick-result[aria-selected=true]")?.id === "quick-result-1"', 'arrow down selects result');
    await key('up');
    await expect('document.querySelector(".quick-result[aria-selected=true]")?.id === "quick-result-0"', 'arrow up selects result');
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    await fs.writeFile(join(scratch, 'pixel-picker.png'), (await page.capturePage()).toPNG());
    await key('escape');
    await expect('!document.querySelector(".quick-switcher")', 'picker dismissed before resizing');
    await run('rex', ['block', 'call', '-s', identity.session, '-b', identity.block, 'resize', JSON.stringify({ columns: 140, rows: 50, cell_width_px: 8, cell_height_px: 16 })]);
    await expect('innerWidth >= 1000', 'desktop Pixel viewport');
    for (const theme of ['light', 'dark']) {
      await command('Theme: ' + (theme === 'light' ? 'Light' : 'Dark'));
      await openPicker('ctrl+p');
      await expect(`(() => { const dialog = document.querySelector('.quick-switcher'); const rect = dialog.getBoundingClientRect(); const style = getComputedStyle(dialog); return rect.right <= innerWidth && rect.bottom <= innerHeight && style.outlineStyle === 'none' && style.borderTopWidth === '1px' && style.backgroundColor === '${theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(34, 34, 37)'}'; })()`, theme + ' picker bounds, border and surface');
      await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
      await fs.writeFile(join(scratch, `pixel-picker-${theme}.png`), (await page.capturePage()).toPNG());
      await key('escape');
      await expect('!document.querySelector(".quick-switcher")', 'themed picker dismissed');
    }
    passed.push('light/dark picker layout in compact and desktop Pixel viewports');
    await run('rex', ['block', 'call', '-s', identity.session, '-b', identity.block, 'resize', JSON.stringify({ columns: 40, rows: 40, cell_width_px: 8, cell_height_px: 16 })]);
    await expect('innerWidth <= 420', 'narrow header viewport');
    await expect(`Array.from(document.querySelector('.app-header').children).every(element => { const rect = element.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth; })`, 'header context and actions fit narrow panes');
    await fs.writeFile(join(scratch, 'pixel-header-narrow.png'), (await page.capturePage()).toPNG());
    await command('Settings: Open');
    await expect(`(() => { const dialog = document.querySelector('.settings-dialog'); const panel = document.querySelector('#settings-panel-appearance'); const rect = dialog.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight && panel.scrollWidth <= panel.clientWidth; })()`, 'settings fit narrow viewport without horizontal scrolling');
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    await fs.writeFile(join(scratch, 'pixel-settings-narrow.png'), (await page.capturePage()).toPNG());
    await key('escape');
    await expect(`!document.querySelector('.settings-dialog').open`, 'narrow settings close');
    await run('rex', ['block', 'call', '-s', identity.session, '-b', identity.block, 'resize', JSON.stringify({ columns: 140, rows: 50, cell_width_px: 8, cell_height_px: 16 })]);
    await expect('innerWidth >= 1000', 'restore desktop viewport');
    await fs.writeFile(join(scratch, 'pixel-header-desktop.png'), (await page.capturePage()).toPNG());
    passed.push('repository context and quiet header controls fit narrow and desktop panes');
    const cursor = selector => evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).cursor`);
    assert.equal(await cursor('.app-header > button'), 'pointer');
    assert.equal(await cursor('.explorer-tab-select'), 'pointer');
    assert.equal(await cursor('.explorer-tab-close'), 'pointer');
    assert.equal(await cursor('.sidebar-resize'), 'col-resize');
    await command('View: Show Changes');
    assert.equal(await cursor('.file-item a'), 'pointer');
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.viewed-toggle')).borderTopWidth`), '0px');
    assert.equal(await cursor('.scope-select-trigger'), 'pointer');
    await evaluate(`document.querySelector('.scope-select-trigger').disabled = true`);
    assert.equal(await cursor('.scope-select-trigger:disabled'), 'default');
    await evaluate(`document.querySelector('.scope-select-trigger').disabled = false`);
    await command('Settings: Open');
    assert.equal(await cursor('.settings-nav-item'), 'default');
    assert.equal(await cursor('.layout-choice'), 'pointer');
    assert.equal(await cursor('.theme-choice'), 'pointer');
    await key('escape');
    await expect('!document.querySelector("dialog[open]")', 'settings dismissed for cursor checks');
    const { cursorShapeFor } = require(join(require.resolve('@zenbu-labs/pixel/package.json'), '..', 'dist/web/cursor.js'));
    const hover = async (selector, shape, modifiers = []) => {
      const point = await evaluate(`(() => { const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:Math.round(rect.x + rect.width / 2),y:Math.round(rect.y + rect.height / 2)}; })()`);
      page.sendInputEvent({ type: 'mouseMove', modifiers, ...point });
      await wait(() => cursorShapeFor(nativeCursor) === shape, selector + ' native ' + shape + ' cursor (received ' + nativeCursor + ')');
      return point;
    };
    await hover('.app-header > button', 'pointer');
    await openPicker('ctrl+p');
    assert.equal(await cursor('.quick-result'), 'pointer');
    await hover('.quick-switcher input', 'text');
    await hover('.quick-result', 'pointer');
    await key('escape');
    await expect('!document.querySelector(".quick-switcher")', 'picker dismissed for resize cursor checks');
    const handle = await evaluate(`(() => { const rect = document.querySelector('.sidebar-resize').getBoundingClientRect(); return {x:Math.round(rect.x + rect.width / 2),y:Math.round(rect.y + rect.height / 2)}; })()`);
    page.sendInputEvent({ type: 'mouseMove', ...handle });
    page.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...handle });
    await expect('document.querySelector(".sidebar-resize").dataset.dragging === "true"', 'resize drag begins');
    assert.equal(await evaluate(`getComputedStyle(document.body, '::after').cursor`), 'col-resize');
    const release = await hover('.app-header > button', 'ew-resize', ['leftButtonDown']);
    page.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...release });
    await expect('document.querySelector(".sidebar-resize").dataset.dragging === "false"', 'resize drag ends');
    await hover('.app-header > button', 'pointer');
    passed.push('action, disabled, input, settings and resize cursors, including Pixel native cursor forwarding');
    await fs.writeFile(join(scratch, 'result.json'), JSON.stringify({ passed }));
  } catch (error) {
    const state = page && await page.executeJavaScript(`({keys:window.testKeys,focus:document.activeElement?.outerHTML,picker:document.querySelector('.quick-switcher')?.outerHTML})`).catch(() => null);
    await fs.writeFile(join(scratch, 'result.json'), JSON.stringify({ passed, error: error.stack, state }));
  } finally {
    app.quit();
  }
}

function selectSession(explicit, environment, sessions) {
  if (explicit || environment) return explicit || environment;
  if (sessions.length === 1) return sessions[0].session_id;
  throw new Error(`Cannot choose a Rex session${sessions.length ? ': ' + sessions.map(session => session.session_id).join(', ') : ': no sessions found'}. Pass one with npm run test:pixel:ui -- SESSION`);
}
exports.selectSession = selectSession;

async function main() {
  const explicit = process.argv[2];
  const environment = process.env.REX_SESSION;
  const sessions = explicit || environment ? [] : JSON.parse((await run('rex', ['ls', '--json'])).stdout).sessions;
  const session = selectSession(explicit, environment, sessions);
  const scratch = await fs.mkdtemp(join(tmpdir(), 'local-diff-pixel-ui-'));
  const root = join(scratch, 'repo');
  let server;
  let block;
  try {
    await fs.mkdir(join(root, 'src/components'), { recursive: true });
    await fs.writeFile(join(root, 'src/components/Button.tsx'), 'export const Button = () => <button>Source preview</button>;\n');
    await fs.writeFile(join(root, 'empty.ts'), '');
    await Promise.all(Array.from({ length: 12 }, (_, index) => fs.writeFile(join(root, `src/components/Panel${index}.tsx`), 'export {};\n')));
    const review = changed => Array.from({ length: 800 }, (_, i) => {
      const value = changed && (i === 3 || i === 50 || i >= 650) ? -1 : i;
      return `export const item${i} = ${value};\n`;
    }).join('');
    await fs.writeFile(join(root, 'review.ts'), review(false));
    await run('git', ['init', '-q'], { cwd: root });
    await run('git', ['add', '.'], { cwd: root });
    await run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'base'], { cwd: root });
    await fs.writeFile(join(root, 'review.ts'), review(true));
    const { startServer } = await import('../dist-node/server.js');
    server = await startServer(root, 0);
    const url = `http://127.0.0.1:${server.address().port}`;
    const cli = join(require.resolve('@zenbu-labs/pixel/package.json'), '..', 'dist/bin.js');
    const opened = await run('rex', ['run', '-s', session, '-c', resolve('.'), '--label', 'Pixel UI checks', '--focus=false', '--json', '--', process.execPath, cli, __filename, '--', url, resolve('hosts/pixel/dist/main.js'), scratch]);
    block = JSON.parse(opened.stdout).block_ids[0];
    await fs.writeFile(join(scratch, 'pane.json'), JSON.stringify({ session, block }));
    let result;
    await wait(async () => {
      try { result = JSON.parse(await fs.readFile(join(scratch, 'result.json'), 'utf8')); return true; }
      catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
    }, 'Pixel integration results (see ' + scratch + ')', 1200);
    for (const check of result.passed) console.log('PASS:', check);
    if (result.error) throw new Error(result.error + '\n' + JSON.stringify(result.state));
    console.log('Pixel screenshot:', join(scratch, 'pixel-picker.png'));
  } finally {
    if (block) await run('rex', ['block', 'close', '-s', session, block]).catch(() => {});
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await fs.rm(root, { recursive: true, force: true });
  }
}

if (process.versions.electron) void checkViewer();
else if (require.main === module) void main().catch(error => { console.error(error); process.exitCode = 1; });
