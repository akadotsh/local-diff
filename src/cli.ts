#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { open, readFile, realpath, unlink, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseCliArgs } from './shared/cliArgs.js';
import { startServer } from './server.js';
import { pixelCommand, runPixelCLI } from './pixel.js';
import { homebrewUpgradeMessage, installedVersion, isHomebrewInstallation, standaloneVersion, upgrade } from './upgrade.js';
import { setupAgents } from './agentSetup.js';
import { discoverRexTarget } from './rexTarget.js';

async function main() {
  const standalone = standaloneVersion !== undefined;
  const commandArgs = process.argv.slice(2);
  if (commandArgs[0] === 'agent') {
    const setupFlags = new Set(commandArgs.slice(2));
    if (
      commandArgs[1] !== 'setup' ||
      setupFlags.size !== commandArgs.length - 2 ||
      [...setupFlags].some(flag => flag !== '--dry-run' && flag !== '--force')
    ) {
      throw new Error('Usage: local-diff agent setup [--dry-run] [--force]');
    }
    console.log(await setupAgents({ dryRun: setupFlags.has('--dry-run'), force: setupFlags.has('--force') }));
    return;
  }
  if (commandArgs[0] === '--version' && commandArgs.length === 1) { console.log(installedVersion()); return; }
  if (commandArgs[0] === 'upgrade') {
    if (standalone) {
      if (isHomebrewInstallation()) throw new Error(homebrewUpgradeMessage);
      throw new Error('To upgrade this standalone installation, rerun: curl -fsSL https://raw.githubusercontent.com/akadotsh/local-diff/main/install.sh | sh');
    }
    if (commandArgs.length > 2 || (commandArgs[1] !== undefined && commandArgs[1] !== '--check')) throw new Error('Usage: local-diff upgrade [--check]');
    if (isHomebrewInstallation(process.argv[1])) throw new Error(homebrewUpgradeMessage);
    await upgrade(commandArgs[1] === '--check');
    return;
  }
  const options = parseCliArgs(process.argv.slice(2), process.cwd());
  if (options.help) {
    console.log('local-diff — review local Git changes\n\nUsage: local-diff [--cwd PATH] [--web | --rex | --no-open]\n\nDefault browser: --web (opens your browser even inside Rex)\nRex terminal viewer: --rex (opens a split or a new Rex tab)\nOptional Rex integration: --split right|left|above|below, --session ID, --block ID\n\nOther commands: local-diff agent setup [--dry-run] [--force], local-diff upgrade [--check], local-diff --version\n\nRun inside a Git repository from any shell or coding agent. Opens your browser, or Pixel in a Rex pane. --no-open prints the viewer URL without opening a window. Requires Git. Requires Node.js 22 or newer for npm installations.');
    return;
  }

  const cwd = options.cwd;
  const repoResult = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
  if (repoResult.error || repoResult.status !== 0) throw new Error(`Run inside a Git repository: ${repoResult.stderr?.trim() || repoResult.error?.message || 'git failed'}`);
  const root = await realpath(repoResult.stdout.trim());
  const useRex = !options.noOpen && !options.web;
  let block = useRex ? options.block : undefined;
  let session = useRex ? options.session || block : undefined;
  if (useRex && !session && (options.rex || process.env.REX_BLOCK || process.env.REX_SESSION)) {
    let pane;
    try { pane = await discoverRexTarget(); }
    catch (error) { throw new Error(`Could not discover the Rex pane: ${error instanceof Error ? error.message : String(error)}. Pass --session and --block explicitly, or use --no-open.`); }
    if (!pane) throw new Error('Could not uniquely identify a Rex destination. Pass --session to open a new tab, or --session and --block to open a split.');
    ({ block, session } = pane);
  }

  const logPath = join(tmpdir(), `local-diff-server-${process.pid}.log`);
  let log: FileHandle | undefined;
  const serverPath = standalone ? undefined : fileURLToPath(new URL('./server.js', import.meta.url));
  const configuredPort = Number(process.env.LOCAL_DIFF_PORT);
  const startPort = Number.isInteger(configuredPort) && configuredPort > 0 ? configuredPort : 4179;
  const endPort = Number.isInteger(configuredPort) && configuredPort > 0 ? configuredPort + 1 : 4200;
  let info: { root: string; port: number } | undefined;
  try {
    for (let port = startPort; port < endPort; port++) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(250) });
        if (response.ok) {
          const data = await response.json() as { app?: string; root?: string; session?: string | null };
          if (data.app === 'local-diff' && data.root === root && data.session === (session ?? null)) {
            info = { root, port };
            break;
          }
          continue;
        }
      } catch {}

      log ??= await open(logPath, 'a');
      const env = {
        ...process.env,
        PORT: String(port),
        REX_SESSION: session || '',
        REX_BLOCK: block || '',
        LOCAL_DIFF_IDLE_TIMEOUT_MS: process.env.LOCAL_DIFF_IDLE_TIMEOUT_MS ?? String(15 * 60_000),
        ...(standalone ? { LOCAL_DIFF_DIST_DIR: join(process.execPath, '..', 'dist') } : {}),
      };
      const child = spawn(process.execPath, standalone ? ['--internal-server'] : [serverPath!], {
        cwd: root,
        detached: true,
        stdio: ['ignore', log.fd, log.fd],
        env,
      });
      child.unref();
      let startupError: Error | undefined;
      child.once('error', error => { startupError = error; });
      if (child.pid) await unlink(join(tmpdir(), `local-diff-${child.pid}.json`)).catch(() => {});

      for (let i = 0; i < 100 && child.pid; i++) {
        try {
          const childInfoPath = join(tmpdir(), `local-diff-${child.pid}.json`);
          info = JSON.parse(await readFile(childInfoPath, 'utf8')) as { root: string; port: number };
          await unlink(childInfoPath);
          break;
        } catch {}
        if (startupError || child.exitCode !== null) break;
        await delay(100);
      }
      if (!info && child.exitCode === null) child.kill('SIGTERM');
      if (info) break;
    }
  } finally {
    await log?.close();
  }
  if (!info) {
    const output = await readFile(logPath, 'utf8').catch(() => '(no server output)');
    const rangeLabel = endPort - startPort === 1 ? `port ${startPort}` : `ports ${startPort}–${endPort - 1}`;
    throw new Error(`local-diff server did not become ready on ${rangeLabel}. Log: ${logPath}\n${output.slice(-4000)}`);
  }

  const url = `http://127.0.0.1:${info.port}`;
  console.log(`Local Diff: ${url}`);
  if (options.noOpen) return;
  if (!session) {
    const [opener, ...args] = process.platform === 'darwin' ? ['open', url]
      : process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url] : ['xdg-open', url];
    const result = spawnSync(opener, args, { encoding: 'utf8', timeout: 5000 });
    if (result.error || result.status !== 0) console.error(`Could not open a browser. Open ${url} manually (for remote sessions, forward this port to your computer).`);
    return;
  }
  const [command, ...viewerArgs] = pixelCommand(url);
  const args = ['run', '--label', 'Local Diff', '-c', root];
  if (block) args.push(`--split=${options.split}`, '--ratio', '50', '--focus=false');
  if (session) args.push('--session', session);
  if (block) args.push('--block', block);
  const result = spawnSync('rex', [...args, '--', command, ...viewerArgs], { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    const output = [result.stderr, result.stdout].filter(Boolean).join('\n').trim();
    throw new Error(`Pixel failed to open the viewer (exit ${result.status}). The server remains running at http://127.0.0.1:${info.port}. Log: ${logPath}${output ? `\n${output}` : ''}${result.error ? `\n${result.error.message}` : ''}`);
  }
  if (!block) console.log('Opened Local Diff in a new Rex tab; the originating pane could not be identified safely.');
}

const reportError = (error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
};

if (process.argv[2] === '--internal-server') void startServer().catch(reportError);
else if (process.argv[2] === '--internal-pixel' && standaloneVersion !== undefined) runPixelCLI();
else void main().catch(reportError);
