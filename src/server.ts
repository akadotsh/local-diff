import { execFile, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants, realpathSync, watch as fsWatch } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { watch } from 'chokidar';
import { standaloneVersion } from './upgrade.js';
import {
  MAX_PATCH_BATCH_SIZE,
  formatShortstat,
  parseGitDiffStatZ,
  type DiffFileSummary,
  type DiffSummaryResponse,
} from './shared/diffSummary.js';
import { patchFileName } from './shared/review.js';
import type { SpawnSyncReturns } from 'node:child_process';

type CommandResult = { status: number | null; stdout: string; stderr: string; error?: Error };
type ReviewClient = ReadableStreamDefaultController<Uint8Array>;

function command(name: string, args: string[], cwd?: string): CommandResult {
  const result: SpawnSyncReturns<string> = spawnSync(name, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', error: result.error };
}

function execCommand(name: string, args: string[], cwd?: string, env?: NodeJS.ProcessEnv): Promise<CommandResult> {
  return new Promise(done => {
    execFile(name, args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) {
        done({ status: 0, stdout: stdout || '', stderr: stderr || '' });
        return;
      }
      const code = (error as NodeJS.ErrnoException & { code?: string | number }).code;
      done({
        status: typeof code === 'number' ? code : null,
        stdout: stdout || '',
        stderr: stderr || '',
        error: typeof code === 'string' ? error : undefined,
      });
    });
  });
}

export function findRepository(cwd = process.cwd()) {
  const result = command('git', ['rev-parse', '--show-toplevel'], cwd);
  if (result.error || result.status !== 0) throw new Error(`Not inside a Git repository: ${result.stderr.trim() || result.error?.message || 'git failed'}`);
  return realpathSync(result.stdout.trim());
}

export function git(root: string, args: string[]) {
  const result = command('git', args, root);
  if (result.error || result.status !== 0) throw new Error(result.stderr.trim() || result.error?.message || `git ${args[0]} failed`);
  return result.stdout;
}

async function gitAsync(root: string, args: string[], env?: NodeJS.ProcessEnv) {
  const result = await execCommand('git', args, root, { ...process.env, ...env, GIT_OPTIONAL_LOCKS: '0' });
  if (result.error || result.status !== 0) throw new Error(result.stderr.trim() || result.error?.message || `git ${args[0]} failed`);
  return result.stdout;
}

export function reviewFile(root: string) {
  return resolve(root, git(root, ['rev-parse', '--git-path', 'local-diff.json']).trim());
}

const DIFF_MODES = ['all', 'working', 'staged', 'checkpoint'];
type Checkpoint = { generation: string; tree: string; createdAt: number };

async function checkpointScope(root: string) {
  const [gitPaths, branch] = await Promise.all([
    gitAsync(root, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--absolute-git-dir', '--git-path', 'index', '--git-path', 'objects']),
    gitAsync(root, ['branch', '--show-current']),
  ]);
  const [common, worktree, index, objects] = gitPaths.trimEnd().split('\n');
  const ref = branch.trim() || `detached:${(await gitAsync(root, ['rev-parse', 'HEAD'])).trim()}`;
  const key = createHash('sha256').update(JSON.stringify([common, worktree, root, ref])).digest('hex');
  const dataHome = process.env.XDG_DATA_HOME || '';
  const data = resolve(isAbsolute(dataHome) ? dataHome : resolve(homedir(), '.local/share'), 'local-diff', 'checkpoints');
  return { directory: resolve(data, key), index, objects, branch: branch.trim() };
}

type CheckpointScope = Awaited<ReturnType<typeof checkpointScope>>;

async function readCheckpoint(scope: CheckpointScope): Promise<Checkpoint | null | undefined> {
  try {
    const value = JSON.parse(await readFile(resolve(scope.directory, 'checkpoint.json'), 'utf8'));
    if (!value || typeof value.generation !== 'string' || !/^[0-9a-f-]{36}$/.test(value.generation)
      || typeof value.tree !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value.tree)
      || !Number.isFinite(value.createdAt) || value.createdAt <= 0 || value.createdAt > 8.64e15) return undefined;
    return value;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
}

function checkpointObjects(scope: CheckpointScope, generation: string): NodeJS.ProcessEnv {
  return {
    GIT_OBJECT_DIRECTORY: resolve(scope.directory, generation),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(scope.objects),
  };
}

async function withTemporaryIndex<T>(
  scope: CheckpointScope,
  run: (env: NodeJS.ProcessEnv) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(resolve(tmpdir(), 'local-diff-index-'));
  const index = resolve(directory, 'index');
  try {
    await copyFile(scope.index, index).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    return await run({ GIT_INDEX_FILE: index });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const temporaryIndexConfig = ['-c', 'core.splitIndex=false', '-c', 'core.fsmonitor=false'];

async function updateCheckpoint(root: string, clear: boolean) {
  const scope = await checkpointScope(root);
  const previous = await readCheckpoint(scope);
  const manifest = resolve(scope.directory, 'checkpoint.json');
  let checkpoint: Checkpoint | null = null;
  if (clear) {
    await unlink(manifest).catch(error => { if (error.code !== 'ENOENT') throw error; });
  } else {
    // Resolve existing ancestors first so a symlink cannot place the snapshot in the worktree.
    let ancestor = scope.directory;
    while (true) {
      const physical = await realpath(ancestor).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (physical) {
        const destination = resolve(physical, relative(ancestor, scope.directory));
        if (destination === root || destination.startsWith(root + sep)) {
          throw new Error('Checkpoint storage must be outside the working tree.');
        }
        break;
      }
      ancestor = dirname(ancestor);
    }
    const generation = randomUUID();
    const objects = checkpointObjects(scope, generation);
    const pending = resolve(scope.directory, generation + '.json');
    await mkdir(objects.GIT_OBJECT_DIRECTORY!, { recursive: true, mode: 0o700 });
    try {
      const tree = await withTemporaryIndex(scope, async index => {
        const env = { ...objects, ...index };
        await gitAsync(root, [...temporaryIndexConfig, 'add', '-A', '--', '.'], env);
        return (await gitAsync(root, [...temporaryIndexConfig, 'write-tree'], env)).trim();
      });
      if ((await checkpointScope(root)).directory !== scope.directory) {
        throw new Error('The branch changed while creating the checkpoint. Try again.');
      }
      checkpoint = { generation, tree, createdAt: Date.now() };
      await writeFile(pending, JSON.stringify(checkpoint), { mode: 0o600 });
      await rename(pending, manifest);
    } catch (error) {
      await Promise.allSettled([rm(objects.GIT_OBJECT_DIRECTORY!, { recursive: true, force: true }), unlink(pending)]);
      throw error;
    }
  }
  if (previous) await rm(resolve(scope.directory, previous.generation), { recursive: true, force: true }).catch(() => {});
  return { createdAt: checkpoint?.createdAt ?? null };
}

async function checkpointDiff(root: string, scope: CheckpointScope, checkpoint: Checkpoint, flags: string[], paths: string[] = []) {
  return withTemporaryIndex(scope, async index => {
    const env = { ...checkpointObjects(scope, checkpoint.generation), ...index };
    const args = [...temporaryIndexConfig, '--literal-pathspecs'];
    if (paths.length) {
      const others = await gitAsync(root, [...args, 'ls-files', '--others', '--exclude-standard', '-z', '--', ...paths], env);
      const untracked = others.split('\0').filter(Boolean);
      if (untracked.length) await gitAsync(root, [...args, 'add', '-N', '--', ...untracked], env);
    } else {
      await gitAsync(root, [...args, 'add', '-N', '-A', '--', '.'], env);
    }
    return gitAsync(root, [...args, 'diff', '--ignore-submodules=dirty', ...flags, checkpoint.tree, '--', ...paths], env);
  });
}

function quoteGitPath(prefix: string, path: string) {
  return /["\\\x00-\x1f\x7f]/.test(path)
    ? `"${prefix}${path.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}"`
    : `${prefix}${path}`;
}

async function readAddedFile(baseRoot: string, file: string) {
  const path = resolve(baseRoot, file);
  if (!path.startsWith(baseRoot + sep)) return null;
  try {
    const filePath = await realpath(path);
    if (!filePath.startsWith(baseRoot + sep)) return null;
    const info = await stat(filePath);
    if (!info.isFile() || info.size > 1_000_000) return null;
    const bytes = await readFile(filePath);
    if (bytes.includes(0)) return null;
    return { bytes, mode: info.mode };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function formatAddedFilePatch(file: string, bytes: Buffer, mode: number) {
  const aPath = quoteGitPath('a/', file);
  const bPath = quoteGitPath('b/', file);
  const fileMode = (mode & 0o111) ? '100755' : '100644';
  if (bytes.length === 0) {
    return `diff --git ${aPath} ${bPath}\nnew file mode ${fileMode}\nindex 0000000..e69de29\n`;
  }
  const text = bytes.toString('utf8');
  const hasTrailingNewline = text.endsWith('\n');
  const lines = (hasTrailingNewline ? text.slice(0, -1) : text).split('\n');
  const hunkHeader = lines.length === 1 ? '@@ -0,0 +1 @@' : `@@ -0,0 +1,${lines.length} @@`;
  const body = lines.map(line => `+${line}`).join('\n') + '\n' + (hasTrailingNewline ? '' : '\\ No newline at end of file\n');
  return `diff --git ${aPath} ${bPath}\nnew file mode ${fileMode}\n--- /dev/null\n+++ ${bPath}\n${hunkHeader}\n${body}`;
}

async function addedFilePatch(baseRoot: string, file: string) {
  const data = await readAddedFile(baseRoot, file);
  return data ? formatAddedFilePatch(file, data.bytes, data.mode) : '';
}

async function addedFilesPatches(baseRoot: string, files: string[]) {
  const chunks: string[] = [];
  const batchSize = 16;
  for (let i = 0; i < files.length; i += batchSize) {
    const batch = await Promise.all(files.slice(i, i + batchSize).map(file => addedFilePatch(baseRoot, file)));
    chunks.push(...batch);
  }
  return chunks.join('');
}

const EMPTY_GIT_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

function parsePorcelainStatusZ(porcelain: string) {
  const statuses: Record<string, string> = Object.create(null);
  const renames: Record<string, string> = Object.create(null);
  const untracked: string[] = [];
  const records = porcelain.split('\0');
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!record) continue;
    const code = record.slice(0, 2);
    const path = record.slice(3);
    statuses[path] = code;
    if (code === '??') {
      untracked.push(path);
    } else if (/[RC]/.test(code)) {
      if (code.includes('R')) renames[path] = records[i + 1];
      i++;
    }
  }
  return { statuses, renames, untracked };
}

async function addedFileSummary(
  baseRoot: string,
  file: string,
  isUntracked: boolean,
  index: number,
): Promise<DiffFileSummary | null> {
  const cleanFile = file.endsWith('/') ? file.slice(0, -1) : file;
  if (!cleanFile) return null;
  const data = await readAddedFile(baseRoot, cleanFile);
  if (!data) return null;
  const { bytes, mode } = data;
  const blobSha = gitBlobSha(bytes);
  let lineCount = 0;
  if (bytes.length > 0) {
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 10 /* \n */) lineCount++;
    }
    if (bytes[bytes.length - 1] !== 10) lineCount++;
  }
  const headerEstimate = 96 + cleanFile.length * 2;
  return {
    name: cleanFile,
    added: lineCount,
    deleted: 0,
    ...(isUntracked ? { untracked: true as const } : {}),
    patchBytes: headerEstimate + bytes.length + lineCount,
    // Bound eager work during refresh while reusing bytes already read for the summary.
    ...(index < 32 && bytes.length <= 4096 ? { patch: formatAddedFilePatch(cleanFile, bytes, mode) } : {}),
    newSha: blobSha,
    signature: `added:${blobSha}`,
  };
}

async function addedFilesSummaries(
  baseRoot: string,
  files: string[],
  isUntracked: boolean,
  offset = 0,
): Promise<DiffFileSummary[]> {
  const out: DiffFileSummary[] = [];
  const batchSize = 16;
  for (let i = 0; i < files.length; i += batchSize) {
    const batch = await Promise.all(
      files.slice(i, i + batchSize).map((file, j) => addedFileSummary(baseRoot, file, isUntracked, offset + i + j)),
    );
    for (const item of batch) {
      if (item) out.push(item);
    }
  }
  return out;
}

async function attachDiffSignatures(
  baseRoot: string,
  entries: Omit<DiffFileSummary, 'signature'>[],
  ignoreWhitespace: boolean,
  checkpointGeneration?: string,
): Promise<DiffFileSummary[]> {
  const wsSuffix = ignoreWhitespace ? ':w1' : '';
  return Promise.all(entries.map(async entry => {
    if (checkpointGeneration) {
      const info = await lstat(resolve(baseRoot, entry.name)).catch(() => undefined);
      const working = info ? `${info.mode}:${info.size}:${info.mtimeMs}:${info.ctimeMs}` : 'deleted';
      return {
        ...entry,
        ...(!entry.oldSha && info ? { patchBytes: info.size } : {}),
        signature: `${checkpointGeneration}:${entry.oldSha ?? 'new'}:${entry.newSha ?? ''}:${working}${wsSuffix}`,
      };
    }
    if (entry.oldSha && entry.newSha) {
      return {
        ...entry,
        signature: `${entry.oldSha}:${entry.newSha}${wsSuffix}`,
      };
    }
    if (entry.newSha && !entry.oldSha) {
      return {
        ...entry,
        signature: `new:${entry.newSha}${wsSuffix}`,
      };
    }
    try {
      const info = await stat(resolve(baseRoot, entry.name));
      return {
        ...entry,
        ...(!entry.oldSha ? { patchBytes: info.size } : {}),
        signature: `${entry.oldSha ?? 'new'}:wt:${info.size}:${Math.trunc(info.mtimeMs)}${wsSuffix}`,
      };
    } catch {
      return {
        ...entry,
        signature: `${entry.oldSha ?? 'missing'}:deleted${wsSuffix}`,
      };
    }
  }));
}

export async function getDiffTreeSummary(
  root: string,
  baseTree: string,
  headTree: string,
  options: { ignoreWhitespace?: boolean } = {},
) {
  const baseRoot = await realpath(root);
  const flags = [
    'diff-tree',
    '-r',
    '--no-abbrev',
    '--raw',
    '--numstat',
    '--shortstat',
    '-z',
    '--find-renames',
    ...(options.ignoreWhitespace ? ['-w'] : []),
    baseTree,
    headTree,
  ];
  const output = await gitAsync(baseRoot, flags);
  const parsed = parseGitDiffStatZ(output);
  const files = await attachDiffSignatures(baseRoot, parsed.files, Boolean(options.ignoreWhitespace));
  return { files, totals: parsed.totals, shortstat: parsed.shortstat };
}

export async function getDiffSummary(
  root: string,
  mode = 'all',
  options: { ignoreWhitespace?: boolean } = {},
): Promise<DiffSummaryResponse> {
  if (!DIFF_MODES.includes(mode)) throw new Error(`Unknown diff mode: ${mode}`);
  const baseRoot = await realpath(root);
  const ignoreWhitespace = Boolean(options.ignoreWhitespace);
  const statFlags = [
    '--no-abbrev',
    '--raw',
    '--numstat',
    '--shortstat',
    '-z',
    '--find-renames',
    ...(ignoreWhitespace ? ['-w'] : []),
  ];

  const [porcelainRaw, scope, headCheck] = await Promise.all([
    gitAsync(baseRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all']),
    checkpointScope(baseRoot),
    mode === 'working' || mode === 'checkpoint'
      ? Promise.resolve({ status: 0, stdout: '', stderr: '' } as CommandResult)
      : execCommand('git', ['rev-parse', '--verify', 'HEAD'], baseRoot, { ...process.env, GIT_OPTIONAL_LOCKS: '0' }),
  ]);
  if (headCheck.error) throw headCheck.error;
  const hasHead = headCheck.status === 0;
  const { statuses, untracked } = parsePorcelainStatusZ(porcelainRaw);

  let checkpoint = await readCheckpoint(scope);
  let trackedFiles: DiffFileSummary[] = [];
  if (mode === 'checkpoint') {
    if (checkpoint) {
      try {
        const raw = await checkpointDiff(baseRoot, scope, checkpoint, ['--no-ext-diff', '--no-textconv', ...statFlags]);
        const parsed = parseGitDiffStatZ(raw);
        trackedFiles = await attachDiffSignatures(baseRoot, parsed.files, ignoreWhitespace, checkpoint.generation);
      } catch {
        checkpoint = undefined;
      }
    }
  } else if (mode === 'all') {
    if (hasHead) {
      const rawOut = await gitAsync(baseRoot, ['diff-index', ...statFlags, 'HEAD']);
      const parsed = parseGitDiffStatZ(rawOut);
      trackedFiles = await attachDiffSignatures(baseRoot, parsed.files, ignoreWhitespace);
    } else {
      const cached = (await gitAsync(baseRoot, ['ls-files', '--cached', '-z'])).split('\0').filter(Boolean);
      trackedFiles = await addedFilesSummaries(baseRoot, cached, false);
    }
  } else if (mode === 'staged') {
    const targetTree = hasHead ? 'HEAD' : EMPTY_GIT_TREE_SHA;
    const rawOut = await gitAsync(baseRoot, ['diff-index', '--cached', ...statFlags, targetTree]);
    const parsed = parseGitDiffStatZ(rawOut);
    trackedFiles = await attachDiffSignatures(baseRoot, parsed.files, ignoreWhitespace);
  } else {
    const rawOut = await gitAsync(baseRoot, ['diff-files', ...statFlags]);
    const parsed = parseGitDiffStatZ(rawOut);
    trackedFiles = await attachDiffSignatures(baseRoot, parsed.files, ignoreWhitespace);
  }

  const untrackedSummaries = mode === 'staged' || mode === 'checkpoint'
    ? []
    : await addedFilesSummaries(baseRoot, untracked, true, trackedFiles.length);

  const files = [...trackedFiles, ...untrackedSummaries];
  let added = 0;
  let deleted = 0;
  for (const file of files) {
    added += file.added;
    deleted += file.deleted;
  }
  const totals = { filesChanged: files.length, added, deleted };
  return {
    app: 'local-diff',
    root: baseRoot,
    branch: scope.branch,
    checkpoint: { createdAt: checkpoint?.createdAt ?? null, unavailable: checkpoint === undefined },
    shortstat: formatShortstat(totals),
    totals,
    files,
    statuses,
    session: process.env.REX_SESSION || null,
  };
}

function selectSingleFilePatch(rawPatch: string, expectedPath: string): string {
  if (!rawPatch) return '';
  const chunks = rawPatch
    .split(/(?=^diff --git )/m)
    .filter(chunk => chunk.startsWith('diff --git '));
  if (chunks.length <= 1) return rawPatch;
  return chunks.find(chunk => patchFileName(chunk) === expectedPath) ?? chunks[0];
}

async function trackedPatch(root: string, mode: string, paths: string[], ignoreWhitespace: boolean, detectRenames: boolean) {
  const target = mode === 'all' ? ['HEAD'] : mode === 'staged' ? ['--cached'] : [];
  const flags = [
    '--no-ext-diff', '--binary',
    detectRenames ? '--find-renames' : '--no-renames',
    ...(ignoreWhitespace ? ['-w'] : []),
  ];
  if (mode === 'checkpoint') {
    const scope = await checkpointScope(root);
    const checkpoint = await readCheckpoint(scope);
    if (!checkpoint) throw new Error('Checkpoint unavailable. Create a checkpoint to continue.');
    return checkpointDiff(root, scope, checkpoint, [...flags, '--no-textconv'], paths);
  }
  return gitAsync(root, ['--literal-pathspecs', 'diff', ...target, ...flags, '--', ...paths]);
}

export async function getFilePatch(
  root: string,
  mode = 'all',
  path: string,
  options: { oldPath?: string; ignoreWhitespace?: boolean } = {},
): Promise<string> {
  if (!DIFF_MODES.includes(mode)) throw new Error(`Unknown diff mode: ${mode}`);
  if (!isSafeRepoPath(path) || (options.oldPath && !isSafeRepoPath(options.oldPath))) {
    throw new Error('Expected a repository-relative file path');
  }
  const baseRoot = await realpath(root);
  const paths = options.oldPath && options.oldPath !== path ? [options.oldPath, path] : [path];
  let unborn = false;
  try {
    const raw = await trackedPatch(baseRoot, mode, paths, Boolean(options.ignoreWhitespace), true);
    if (raw || mode === 'staged' || mode === 'checkpoint') return selectSingleFilePatch(raw, path);
  } catch (error) {
    if (mode !== 'all') throw error;
    const head = await execCommand('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], baseRoot, { ...process.env, GIT_OPTIONAL_LOCKS: '0' });
    if (head.error || head.status !== 1) throw error;
    unborn = true;
  }
  const listed = await gitAsync(baseRoot, [
    '--literal-pathspecs', 'ls-files', ...(unborn ? ['--cached'] : []),
    '--others', '--exclude-standard', '-z', '--', path,
  ]);
  return listed.split('\0').includes(path) ? addedFilePatch(baseRoot, path) : '';
}

export async function getSnapshot(root: string, mode = 'all', options: { ignoreWhitespace?: boolean } = {}) {
  if (!DIFF_MODES.includes(mode)) throw new Error(`Unknown diff mode: ${mode}`);
  const baseRoot = await realpath(root);
  const diffFlags = ['--no-ext-diff', '--binary', '--find-renames', ...(options.ignoreWhitespace ? ['-w'] : [])];
  let tracked = '';
  if (mode === 'checkpoint') {
    const scope = await checkpointScope(baseRoot);
    const checkpoint = await readCheckpoint(scope);
    const patch = checkpoint ? await checkpointDiff(baseRoot, scope, checkpoint, [...diffFlags, '--no-textconv']) : '';
    return { app: 'local-diff', root: baseRoot, branch: scope.branch, patch };
  }
  if (mode === 'all') {
    const head = await execCommand('git', ['rev-parse', '--verify', 'HEAD'], baseRoot, { ...process.env, GIT_OPTIONAL_LOCKS: '0' });
    if (head.error) throw head.error;
    if (head.status === 0) tracked = await gitAsync(baseRoot, ['diff', 'HEAD', ...diffFlags]);
    else {
      const cached = (await gitAsync(baseRoot, ['ls-files', '--cached', '-z'])).split('\0').filter(Boolean);
      tracked = await addedFilesPatches(baseRoot, cached);
    }
  } else tracked = mode === 'staged'
    ? await gitAsync(baseRoot, ['diff', '--cached', ...diffFlags])
    : await gitAsync(baseRoot, ['diff', ...diffFlags]);
  const untracked = mode === 'staged' ? [] : (await gitAsync(baseRoot, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean);
  const [extra, branch] = await Promise.all([
    addedFilesPatches(baseRoot, untracked),
    gitAsync(baseRoot, ['branch', '--show-current']),
  ]);
  return { app: 'local-diff', root: baseRoot, branch: branch.trim(), patch: tracked + extra };
}

export async function repositoryFiles(root: string) {
  const run = (args: string[]) => new Promise<string>((done, reject) => {
    execFile('git', args, { cwd: root, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => error ? reject(error) : done(stdout));
  });
  const [listing, porcelain] = await Promise.all([
    run(['ls-files', '--cached', '--others', '--exclude-standard', '-z']),
    run(['status', '--porcelain=v1', '-z', '--untracked-files=all']),
  ]);
  const statuses: Record<string, string> = Object.create(null);
  const renames: Record<string, string> = Object.create(null);
  const records = porcelain.split('\0');
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!record) continue;
    const code = record.slice(0, 2);
    statuses[record.slice(3)] = code;
    if (/[RC]/.test(code)) {
      if (code.includes('R')) renames[record.slice(3)] = records[i + 1];
      i++;
    }
  }
  // Git has no empty directories; deleted tracked paths remain visible with their status.
  return { paths: [...new Set(listing.split('\0').filter(path => path && !path.split('/').includes('.git')))], statuses, renames };
}

function isSafeRepoPath(path: string) {
  return Boolean(
    path
    && !isAbsolute(path)
    && !/^[a-z]:/i.test(path)
    && !(process.platform === 'win32' && path.includes('\\'))
    && !path.includes('\0')
    && !path.split('/').some(part => part === '..' || part === '.' || part === '.git' || !part),
  );
}

function gitBlobSha(content: Uint8Array): string {
  return createHash('sha1').update(`blob ${content.byteLength}\0`).update(content).digest('hex');
}

function decodeUtf8Text(content: Uint8Array): { contents: string; blobSha: string } | Response {
  if (content.byteLength > 1_000_000) return Response.json({ error: 'File is too large to preview (1 MB limit)' }, { status: 413 });
  if (content.includes(0)) return Response.json({ error: 'Binary files cannot be previewed' }, { status: 415 });
  try {
    return {
      contents: new TextDecoder('utf-8', { fatal: true }).decode(content),
      blobSha: gitBlobSha(content),
    };
  } catch {
    return Response.json({ error: 'File is binary or is not UTF-8 text' }, { status: 415 });
  }
}

async function readWorkingTreeText(root: string, path: string): Promise<{ contents: string; blobSha: string } | Response> {
  try {
    const base = await realpath(root);
    const target = await realpath(resolve(base, path));
    if (!target.startsWith(base + sep)) return Response.json({ error: 'File is outside the repository' }, { status: 403 });
    if (target.slice(base.length + 1).split(sep).includes('.git')) return Response.json({ error: 'Git metadata cannot be previewed' }, { status: 403 });
    const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await handle.stat();
      if (!info.isFile()) return Response.json({ error: 'Not a regular file' }, { status: 400 });
      if (info.size > 1_000_000) return Response.json({ error: 'File is too large to preview (1 MB limit)' }, { status: 413 });
      const bytes = Buffer.alloc(1_000_001);
      let bytesRead = 0;
      while (bytesRead < bytes.length) {
        const chunk = await handle.read(bytes, bytesRead, bytes.length - bytesRead, bytesRead);
        if (!chunk.bytesRead) break;
        bytesRead += chunk.bytesRead;
      }
      return decodeUtf8Text(bytes.subarray(0, bytesRead));
    } finally { await handle.close(); }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return Response.json({ error: code === 'ENOENT' ? 'File no longer exists' : 'Could not read file' }, { status: code === 'ENOENT' ? 404 : 400 });
  }
}

async function readGitBlobText(root: string, revision: string, path: string, env?: NodeJS.ProcessEnv): Promise<{ contents: string; blobSha: string } | Response> {
  const base = await realpath(root);
  return new Promise(done => {
    execFile(
      'git',
      ['cat-file', 'blob', `${revision}:${path}`],
      { cwd: base, env: { ...process.env, ...env, GIT_OPTIONAL_LOCKS: '0' }, encoding: 'buffer', maxBuffer: 1_050_000 },
      (error, stdout) => {
        if (error) {
          const isMaxBuffer = /maxBuffer/i.test(error.message);
          done(Response.json(
            { error: isMaxBuffer ? 'File is too large to preview (1 MB limit)' : 'File not found in Git revision' },
            { status: isMaxBuffer ? 413 : 404 },
          ));
          return;
        }
        done(decodeUtf8Text(stdout));
      },
    );
  });
}

export async function repositoryFile(root: string, path: string) {
  if (!isSafeRepoPath(path)) {
    return Response.json({ error: 'Expected a repository-relative file path' }, { status: 400 });
  }
  const result = await readWorkingTreeText(root, path);
  if (result instanceof Response) return result;
  return Response.json(
    { name: path, contents: result.contents },
    { headers: { etag: `"${result.blobSha}"` } },
  );
}

export async function diffContextFiles(root: string, mode = 'all', newPath: string, oldPath = newPath, pureRename = false) {
  if (!DIFF_MODES.includes(mode)) {
    return Response.json({ error: `Unknown diff mode: ${mode}` }, { status: 400 });
  }
  if (!isSafeRepoPath(newPath) || (!pureRename && !isSafeRepoPath(oldPath))) {
    return Response.json({ error: 'Expected a repository-relative file path' }, { status: 400 });
  }
  const readNew = mode === 'staged'
    ? readGitBlobText(root, ':0', newPath)
    : readWorkingTreeText(root, newPath);
  if (pureRename) {
    const newResult = await readNew;
    if (newResult instanceof Response) return newResult;
    return Response.json(
      { oldFile: null, newFile: { name: newPath, contents: newResult.contents } },
      { headers: { 'x-new-blob-sha': newResult.blobSha } },
    );
  }
  const scope = mode === 'checkpoint' ? await checkpointScope(root) : undefined;
  const checkpoint = scope && await readCheckpoint(scope);
  if (scope && !checkpoint) return Response.json({ error: 'Checkpoint unavailable' }, { status: 404 });
  const readOld = readGitBlobText(root, checkpoint ? checkpoint.tree : mode === 'working' ? ':0' : 'HEAD',
    oldPath, scope && checkpoint ? checkpointObjects(scope, checkpoint.generation) : undefined);
  const [oldResult, newResult] = await Promise.all([readOld, readNew]);
  if (oldResult instanceof Response) return oldResult;
  if (newResult instanceof Response) return newResult;
  return Response.json(
    {
      oldFile: { name: oldPath, contents: oldResult.contents },
      newFile: { name: newPath, contents: newResult.contents },
    },
    {
      headers: {
        'x-old-blob-sha': oldResult.blobSha,
        'x-new-blob-sha': newResult.blobSha,
      },
    },
  );
}

type RexRunner = (args: string[]) => CommandResult | Promise<CommandResult>;

const AGENT_NAMES: Record<string, string> = {
  agy: 'Antigravity',
  antigravity: 'Antigravity',
  'antigravity-cli': 'Antigravity',
  codex: 'Codex',
  claude: 'Claude',
  'claude-code': 'Claude',
  opencode: 'OpenCode',
  gemini: 'Gemini',
  'gemini-cli': 'Gemini',
  aider: 'Aider',
  amp: 'Amp',
  goose: 'Goose',
  'cursor-agent': 'Cursor Agent',
  droid: 'Droid',
};

const AGENT_SCRIPT_PATTERNS: readonly [RegExp, string][] = [
  [/(?:^|[\\/])antigravity-cli(?:[\\/]|$)/i, 'Antigravity'],
  [/(?:^|[\\/])@anthropic-ai[\\/]claude-code(?:[\\/]|$)/i, 'Claude'],
  [/(?:^|[\\/])@openai[\\/]codex(?:[\\/]|$)/i, 'Codex'],
  [/(?:^|[\\/])@google[\\/]gemini-cli(?:[\\/]|$)/i, 'Gemini'],
  [/(?:^|[\\/])@sourcegraph[\\/]amp(?:[\\/]|$)/i, 'Amp'],
  [/(?:^|[\\/])opencode(?:[\\/.-]|$)/i, 'OpenCode'],
  [/(?:^|[\\/])aider(?:[\\/.-]|$)/i, 'Aider'],
];

function commandBasename(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  const token = raw.trim().split(/\s+/, 1)[0]?.replace(/^-+/, '');
  if (!token) return undefined;
  const base = token.split(/[\\/]/).filter(Boolean).pop()?.toLowerCase();
  return base?.replace(/\.(?:[cm]?js|py|exe|cmd|bat)$/i, '');
}

function detectProcessAgent(proc: unknown): { agent: string; cwd?: string } | undefined {
  if (!proc || typeof proc !== 'object') return undefined;
  const record = proc as Record<string, unknown>;
  const cwd = typeof record.cwd === 'string' ? record.cwd : undefined;
  for (const field of [record.name, record.invoked_path, record.argv0, record.script, record.path]) {
    const base = commandBasename(field);
    if (base && Object.hasOwn(AGENT_NAMES, base)) return { agent: AGENT_NAMES[base], cwd };
  }
  if (typeof record.script === 'string') {
    for (const [pattern, agent] of AGENT_SCRIPT_PATTERNS) {
      if (pattern.test(record.script)) return { agent, cwd };
    }
  }
  return undefined;
}

async function agentPanes(session: string, rexCommand: RexRunner, repoRoot?: string) {
  const listed = await rexCommand(['block', 'ls', '-s', session, '--json']);
  if (listed.error || listed.status !== 0) throw new Error(listed.stderr.trim() || listed.error?.message || 'Could not list Rex panes');
  const candidates = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      const id = record.block_id || record.blockId;
      if (typeof id === 'string') candidates.add(id);
      Object.values(record).forEach(visit);
    }
  };
  visit(JSON.parse(listed.stdout));
  const inspected = await Promise.all([...candidates].map(async id => {
    const result = await rexCommand(['block', 'call', '-s', session, '-b', id, 'process']);
    if (result.error || result.status !== 0) return undefined;
    try {
      const parsed = JSON.parse(result.stdout) as { foreground?: Record<string, unknown>; ancestors?: unknown[] };
      const chain = [parsed.foreground, ...(Array.isArray(parsed.ancestors) ? parsed.ancestors : [])];
      let matched: { agent: string; cwd?: string } | undefined;
      for (const entry of chain) {
        matched = detectProcessAgent(entry);
        if (matched) break;
      }
      try {
        const status = await rexCommand(['block', 'call', '-s', session, '-b', id, 'program_status']);
        if (!status.error && status.status === 0) {
          const { records } = JSON.parse(status.stdout);
          for (const record of Array.isArray(records) ? records : []) {
            const app = record?.effective_app ?? record?.app;
            if (typeof app !== 'string' || !Object.hasOwn(AGENT_NAMES, app.toLowerCase())) continue;
            if (!['idle', 'working', 'blocked'].includes(record.state)) continue;
            const owner = record.owner;
            if (!owner || !Number.isInteger(owner.pid) || typeof owner.name !== 'string') continue;
            const process = chain.find(entry => entry && typeof entry === 'object'
              && (entry as Record<string, unknown>).pid === owner.pid
              && (entry as Record<string, unknown>).name === owner.name) as Record<string, unknown> | undefined;
            if (!process) continue;
            matched = { agent: AGENT_NAMES[app.toLowerCase()], cwd: typeof process.cwd === 'string' ? process.cwd : undefined };
            break;
          }
        }
      } catch {
        /* Older Rex servers may not support program status; keep process detection. */
      }
      if (!matched) return undefined;
      const rawCwd = matched.cwd ?? (typeof parsed.foreground?.cwd === 'string' ? parsed.foreground.cwd : undefined);
      const inRepo = Boolean(repoRoot && rawCwd && (rawCwd === repoRoot || rawCwd.startsWith(repoRoot + sep)));
      const folder = rawCwd?.split(/[\\/]/).filter(Boolean).pop();
      return {
        id,
        agent: matched.agent,
        label: folder ? `${matched.agent} · ${folder}` : matched.agent,
        ...(inRepo ? { inRepo: true as const } : {}),
      };
    } catch {
      /* A pane may exit while its process is being inspected. */
      return undefined;
    }
  }));
  const blocks = inspected.filter((block): block is { id: string; label: string; agent: string; inRepo?: true } => block !== undefined);
  blocks.sort((a, b) => Number(Boolean(b.inRepo)) - Number(Boolean(a.inRepo)));
  return blocks;
}

function isLoopbackHost(rawHost: string) {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL('http://' + rawHost).hostname);
  } catch {
    return false;
  }
}

export function createApp(
  root: string,
  token: string,
  reviewsPath = reviewFile(root),
  clients = new Set<ReviewClient>(),
  rexCommand: RexRunner = (args: string[]) => execCommand('rex', args),
  onClientsChange?: (count: number) => void,
) {
  const canonicalRoot = (() => { try { return realpathSync(root); } catch { return root; } })();
  const dist = process.env.LOCAL_DIFF_DIST_DIR ? resolve(process.env.LOCAL_DIFF_DIST_DIR) : standaloneVersion !== undefined ? resolve(dirname(process.execPath), 'dist') : resolve(dirname(fileURLToPath(import.meta.url)), '../dist');
  type CachedListing = {
    paths: string[];
    pathSet: Set<string>;
    statuses: Record<string, string>;
    json: string;
  };
  let listing: Promise<CachedListing> | undefined;
  const getListing = () => {
    if (!listing) {
      const pending = repositoryFiles(canonicalRoot).then(result => ({
        ...result,
        pathSet: new Set(result.paths),
        json: JSON.stringify(result),
      }));
      listing = pending;
      pending.catch(() => { if (listing === pending) listing = undefined; });
    }
    return listing;
  };
  const handler = async (req: Request) => {
    const url = new URL(req.url);
    if (!isLoopbackHost(req.headers.get('host') || url.host)) return new Response('Forbidden host', { status: 403 });
    if (url.pathname === '/api/status' && req.method === 'GET') {
      return Response.json({ app: 'local-diff', root: canonicalRoot, session: process.env.REX_SESSION || null });
    }
    const headerAuthorized = req.headers.get('x-review-token') === token;
    const queryOrHeaderAuthorized = headerAuthorized || url.searchParams.get('token') === token;
    if (url.pathname === '/api/file-asset' && req.method === 'GET') {
      if (!queryOrHeaderAuthorized) return new Response('Forbidden', { status: 403 });
      const files = await getListing().catch(() => null);
      const path = url.searchParams.get('path') || '';
      if (!files?.pathSet.has(path)) return new Response('File not found', { status: 404 });
      if (!/\.(png|jpe?g|gif|webp|avif|svg)$/i.test(path)) return new Response('Unsupported image', { status: 415 });
      try {
        const base = await realpath(canonicalRoot), target = await realpath(resolve(base, path));
        if (!target.startsWith(base + sep) || target.slice(base.length + 1).split(sep).includes('.git')) return new Response('Forbidden', { status: 403 });
        const info = await stat(target);
        if (!info.isFile() || info.size > 5_000_000) return new Response('Image too large', { status: 413 });
        const bytes = await readFile(target);
        if (bytes.includes(0) && extname(path).toLowerCase() === '.svg') return new Response('Invalid SVG', { status: 415 });
        const type = ({'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.avif':'image/avif','.svg':'image/svg+xml'} as Record<string,string>)[extname(path).toLowerCase()];
        if (type === 'image/svg+xml') {
          return new Response(bytes, {
            headers: {
              'content-type': type,
              'x-content-type-options': 'nosniff',
              'content-security-policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
            },
          });
        }
        return new Response(bytes, { headers: { 'content-type': type, 'x-content-type-options': 'nosniff' } });
      } catch { return new Response('File not found', { status: 404 }); }
    }
    if (url.pathname === '/api/files' || url.pathname === '/api/file') {
      if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 });
      if (!headerAuthorized) return new Response('Forbidden', { status: 403 });
      try {
        const files = await getListing();
        if (url.pathname === '/api/files') return new Response(files.json, { headers: { 'content-type': 'application/json; charset=utf-8' } });
        const path = url.searchParams.get('path') || '';
        if (!files.pathSet.has(path)) return Response.json({ error: 'File is not in the repository listing' }, { status: 404 });
        return repositoryFile(canonicalRoot, path);
      } catch { return Response.json({ error: 'Could not list repository files' }, { status: 500 }); }
    }
    if (url.pathname === '/events') {
      if (!queryOrHeaderAuthorized) return new Response('Forbidden', { status: 403 });
      return new Response(new ReadableStream<Uint8Array>({
        start(c) {
          clients.add(c);
          onClientsChange?.(clients.size);
          c.enqueue(new TextEncoder().encode(': connected\n\n'));
          req.signal.addEventListener('abort', () => {
            if (clients.delete(c)) onClientsChange?.(clients.size);
          }, { once: true });
        },
      }), { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
    }
    if (url.pathname === '/api/checkpoint') {
      if (!headerAuthorized) return new Response('Forbidden', { status: 403 });
      if (req.method !== 'POST' && req.method !== 'DELETE') return new Response('Method not allowed', { status: 405 });
      try {
        const checkpoint = await updateCheckpoint(canonicalRoot, req.method === 'DELETE');
        for (const client of clients) {
          try { client.enqueue(new TextEncoder().encode('data: update\n\n')); }
          catch { clients.delete(client); }
        }
        return Response.json(checkpoint);
      } catch (error) {
        return Response.json({ error: String(error) }, { status: 400 });
      }
    }
    if (url.pathname === '/api/diff-summary' && req.method === 'GET') {
      if (!headerAuthorized) return new Response('Forbidden', { status: 403 });
      try {
        const ignoreWhitespace = url.searchParams.get('ignoreWhitespace') === '1';
        return Response.json(
          await getDiffSummary(canonicalRoot, url.searchParams.get('mode') || 'all', { ignoreWhitespace }),
        );
      } catch (error) {
        return Response.json({ error: String(error) }, { status: 400 });
      }
    }
    if (url.pathname === '/api/diff-patches' && req.method === 'POST') {
      if (!headerAuthorized) return new Response('Forbidden', { status: 403 });
      try {
        const { mode, paths, ignoreWhitespace } = await req.json();
        if (!DIFF_MODES.includes(mode) || !Array.isArray(paths)
          || !paths.length || paths.length > MAX_PATCH_BATCH_SIZE || paths.some(path => typeof path !== 'string' || !isSafeRepoPath(path))) {
          return Response.json({ error: 'Invalid patch request' }, { status: 400 });
        }
        // Renames use the single-file route with both paths. Never pair unrelated additions and deletions.
        const raw = await trackedPatch(canonicalRoot, mode, paths, ignoreWhitespace === true, false);
        const patches = new Map<string, string | null>();
        for (const chunk of raw.split(/(?=^diff )/m)) {
          if (!chunk.startsWith('diff --git ')) continue;
          const name = patchFileName(chunk);
          if (name !== 'unknown') patches.set(name, patches.has(name) ? null : chunk);
        }
        return Response.json(paths.map(path => patches.get(path) ?? null));
      } catch (error) {
        return Response.json({ error: String(error) }, { status: 400 });
      }
    }
    if (url.pathname === '/api/diff-patch' && req.method === 'GET') {
      if (!headerAuthorized) return new Response('Forbidden', { status: 403 });
      const path = url.searchParams.get('path') || '';
      const oldPath = url.searchParams.get('oldPath') || undefined;
      if (!isSafeRepoPath(path) || (oldPath && !isSafeRepoPath(oldPath))) {
        return Response.json({ error: 'Expected a repository-relative file path' }, { status: 400 });
      }
      try {
        const ignoreWhitespace = url.searchParams.get('ignoreWhitespace') === '1';
        const patch = await getFilePatch(
          canonicalRoot,
          url.searchParams.get('mode') || 'all',
          path,
          { oldPath, ignoreWhitespace },
        );
        return Response.json({ path, ...(oldPath ? { oldPath } : {}), patch });
      } catch (error) {
        return Response.json({ error: String(error) }, { status: 400 });
      }
    }
    if (url.pathname === '/api/diff' && req.method === 'GET') {
      if (!headerAuthorized) return new Response('Forbidden', { status: 403 });
      try {
        const ignoreWhitespace = url.searchParams.get('ignoreWhitespace') === '1';
        return Response.json({
          ...await getSnapshot(canonicalRoot, url.searchParams.get('mode') || 'all', { ignoreWhitespace }),
          statuses: (await repositoryFiles(canonicalRoot)).statuses,
          session: process.env.REX_SESSION || null,
        });
      }
      catch (error) { return Response.json({ error: String(error) }, { status: 400 }); }
    }
    if (url.pathname === '/api/stage') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      if (!headerAuthorized) return new Response('Forbidden', { status: 403 });
      try {
        const { path, action } = await req.json();
        if (typeof path !== 'string' || !isSafeRepoPath(path) || !['stage', 'unstage'].includes(action)) {
          return Response.json({ error: 'Invalid file or action' }, { status: 400 });
        }
        const { statuses, renames } = await repositoryFiles(canonicalRoot);
        const status = statuses[path];
        if (!status) return Response.json({ error: 'File has no changes' }, { status: 409 });
        if (status.includes('U') || ['AA', 'DD'].includes(status)) {
          return Response.json({ error: 'Resolve merge conflicts before staging this file' }, { status: 409 });
        }
        const paths = [path];
        if (renames[path] && (action === 'unstage' || status[1] === 'R')) paths.push(renames[path]);
        await gitAsync(canonicalRoot, ['--literal-pathspecs', ...(action === 'stage' ? ['add', '-A'] : ['reset', '-q']), '--', ...paths]);
        listing = undefined;
        for (const client of clients) {
          try { client.enqueue(new TextEncoder().encode('data: update\n\n')); }
          catch { clients.delete(client); }
        }
        return Response.json({ ok: true });
      } catch (error) { return Response.json({ error: String(error) }, { status: 400 }); }
    }
    if (url.pathname === '/api/diff-files' && req.method === 'GET') {
      if (!headerAuthorized) return new Response('Forbidden', { status: 403 });
      try {
        return await diffContextFiles(
          canonicalRoot,
          url.searchParams.get('mode') || 'all',
          url.searchParams.get('path') || '',
          url.searchParams.get('oldPath') || undefined,
          url.searchParams.get('pureRename') === '1',
        );
      } catch (error) { return Response.json({ error: String(error) }, { status: 400 }); }
    }
    if (url.pathname === '/api/reviews' && req.method === 'GET') {
      if (!headerAuthorized) return new Response('Forbidden', { status: 403 });
      try { return Response.json(JSON.parse(await readFile(reviewsPath, 'utf8'))); }
      catch { return Response.json([]); }
    }
    if (url.pathname === '/api/reviews' && req.method === 'POST') {
      if (!headerAuthorized) return new Response('Forbidden', { status: 403 });
      try { const reviews = await req.json(); if (!Array.isArray(reviews)) return new Response('Reviews must be an array', { status: 400 }); await writeFile(reviewsPath, JSON.stringify(reviews, null, 2)); return Response.json({ ok: true }); }
      catch { return new Response('Invalid JSON', { status: 400 }); }
    }
    if (url.pathname === '/api/targets' && req.method === 'GET') {
      if (!headerAuthorized) return new Response('Forbidden', { status: 403 });
      const rexSession = process.env.REX_SESSION;
      if (!rexSession) return Response.json({ blocks: [] });
      try { return Response.json({ blocks: await agentPanes(rexSession, rexCommand, canonicalRoot) }); }
      catch (error) { return Response.json({ error: String(error) }, { status: 502 }); }
    }
    if (url.pathname === '/api/send' && req.method === 'POST') {
      if (!headerAuthorized) return new Response('Forbidden', { status: 403 });
      const rexSession = process.env.REX_SESSION;
      if (!rexSession) return Response.json({ error: 'Rex session is unavailable' }, { status: 503 });
      try {
        const { blockId, message } = await req.json() as { blockId?: unknown; message?: unknown };
        if (typeof blockId !== 'string' || typeof message !== 'string' || !message.trim() || message.length > 30000) return new Response('Invalid destination or message', { status: 400 });
        let blocks: Awaited<ReturnType<typeof agentPanes>>;
        try { blocks = await agentPanes(rexSession, rexCommand, canonicalRoot); }
        catch (error) { return Response.json({ error: String(error) }, { status: 502 }); }
        if (!blocks.some(block => block.id === blockId)) return Response.json({ error: 'Selected pane is no longer running a recognized coding agent in this Rex session' }, { status: 403 });
        const result = await rexCommand(['send', '-s', rexSession, '-b', blockId, message]);
        if (result.error || result.status !== 0) return Response.json({ error: result.stderr.trim() || result.error?.message || 'Rex could not send to that pane' }, { status: 502 });
        return Response.json({ ok: true });
      } catch (error) { return Response.json({ error: String(error) }, { status: 400 }); }
    }
    if (url.pathname === '/') {
      try { const index = await readFile(resolve(dist, 'index.html'), 'utf8'); return new Response(index.replace('</head>', `<meta name="review-token" content="${token}"></head>`), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } }); }
      catch { return new Response('Build the frontend first with `npm run build`.', { status: 503 }); }
    }
    if (url.pathname.startsWith('/assets/')) {
      const path = resolve(dist, url.pathname.slice(1));
      if (!path.startsWith(dist + sep)) return new Response('Not found', { status: 404 });
      try {
        const info = await stat(path);
        if (!info.isFile()) return new Response('Not found', { status: 404 });
        const type = ({ '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.map': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' } as Record<string, string>)[extname(path)] || 'application/octet-stream';
        return new Response(await readFile(path), { headers: { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' } });
      } catch { return new Response('Not found', { status: 404 }); }
    }
    return new Response('Not found', { status: 404 });
  };
  return Object.assign(handler, { invalidateFiles: () => { listing = undefined; } });
}

async function toRequest(incoming: IncomingMessage, signal: AbortSignal) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
  let body: Buffer | undefined;
  if (incoming.method !== 'GET' && incoming.method !== 'HEAD') {
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    body = Buffer.concat(chunks);
  }
  return new Request(`http://127.0.0.1${incoming.url || '/'}`, { method: incoming.method || 'GET', headers, body, signal, ...(body ? { duplex: 'half' } : {}) } as RequestInit);
}

async function sendResponse(response: Response, outgoing: ServerResponse) {
  const headers = Object.fromEntries(response.headers.entries());
  outgoing.writeHead(response.status, headers);
  if (!response.body) { outgoing.end(); return; }
  Readable.fromWeb(response.body as import('node:stream/web').ReadableStream).pipe(outgoing);
}

const WATCH_IGNORED = [
  /(?:^|[\\/])\.git(?:[\\/](?:objects|logs|hooks|info|worktrees)(?:[\\/]|$)|[\\/](?:local-diff\.json|index\.lock)$)/,
  /(?:^|[\\/])(?:node_modules|\.pnpm-store|\.nx|\.next|\.nuxt|\.turbo|\.venv|__pycache__|\.cache|\.parcel-cache|\.vite|coverage|target|\.svelte-kit|\.output)(?:[\\/]|$)/,
];

export function isIgnoredWatchPath(path: string) {
  return WATCH_IGNORED.some(pattern => pattern.test(path));
}

export async function startServer(
  root = findRepository(),
  port = Number(process.env.PORT) || 4179,
  token: string = randomUUID(),
  idleTimeoutMs = Number(process.env.LOCAL_DIFF_IDLE_TIMEOUT_MS) || 0,
): Promise<HttpServer> {
  const canonicalRoot = await realpath(root).catch(() => root);
  const clients = new Set<ReviewClient>();
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let activeRequests = 0;
  let server: HttpServer;
  const shutdown = () => { server.close(); server.closeAllConnections(); };
  const resetIdleTimer = () => {
    if (idleTimeoutMs <= 0) return;
    clearTimeout(idleTimer);
    if (clients.size === 0 && activeRequests === 0 && server.listening) {
      idleTimer = setTimeout(shutdown, idleTimeoutMs);
      idleTimer.unref?.();
    }
  };
  const app = createApp(canonicalRoot, token, undefined, clients, undefined, () => resetIdleTimer());
  server = createServer(async (incoming, outgoing) => {
    activeRequests++;
    resetIdleTimer();
    const abort = new AbortController();
    incoming.once('aborted', () => abort.abort());
    outgoing.once('close', () => {
      if (!outgoing.writableEnded) abort.abort();
      activeRequests--;
      resetIdleTimer();
    });
    try { await sendResponse(await app(await toRequest(incoming, abort.signal)), outgoing); }
    catch (error) { if (!outgoing.headersSent) outgoing.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); outgoing.end(String(error)); }
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (error: Error) => rejectListen(error);
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => { server.off('error', onError); resolveListen(); });
  });
  const refresh = () => {
    app.invalidateFiles();
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      for (const client of clients) {
        try { client.enqueue(new TextEncoder().encode('data: update\n\n')); }
        catch {
          if (clients.delete(client)) resetIdleTimer();
        }
      }
    }, 250);
  };
  type ActiveWatcher = { close: () => Promise<void> | void };
  const startChokidarWatcher = (usePolling = false): ActiveWatcher => {
    let switched = false;
    const current = watch(canonicalRoot, { ignored: WATCH_IGNORED, ignoreInitial: true, usePolling, interval: 1000, binaryInterval: 1000 });
    current.on('all', refresh).on('error', error => {
      if (switched || current.closed) return;
      const code = (error as NodeJS.ErrnoException).code;
      if (!usePolling && (code === 'EMFILE' || code === 'ENOSPC')) {
        switched = true;
        console.error('[local-diff] File watcher limit reached; switching to polling.');
        void current.close();
        current.on('error', () => {});
        watcher = startChokidarWatcher(true);
        refresh();
      } else console.error('[local-diff] File watcher error:', error);
    });
    return current;
  };
  const startWatcher = (): ActiveWatcher => {
    const preferNative = (process.platform === 'darwin' || process.platform === 'win32') && process.env.LOCAL_DIFF_WATCHER !== 'chokidar';
    if (!preferNative) return startChokidarWatcher(false);
    try {
      let switched = false;
      const native = fsWatch(canonicalRoot, { recursive: true }, (_eventType, filename) => {
        if (typeof filename === 'string' && isIgnoredWatchPath(filename)) return;
        refresh();
      });
      native.on('error', error => {
        if (switched) return;
        switched = true;
        const code = (error as NodeJS.ErrnoException).code;
        console.error(`[local-diff] Native file watcher error (${code || 'unknown'}); switching to fallback watcher.`);
        native.close();
        watcher = startChokidarWatcher(code === 'EMFILE' || code === 'ENOSPC');
        refresh();
      });
      return native;
    } catch {
      return startChokidarWatcher(false);
    }
  };
  let watcher: ActiveWatcher = startWatcher();
  // Linked worktrees keep the index outside the working-tree watcher.
  const indexPath = resolve(canonicalRoot, git(canonicalRoot, ['rev-parse', '--git-path', 'index']).trim());
  const indexWatcher = indexPath.startsWith(canonicalRoot + sep) ? undefined
    : watch(indexPath, { ignoreInitial: true }).on('all', refresh).on('error', error => {
      console.error('[local-diff] Index watcher error:', error);
    });
  const address = server.address() as AddressInfo;
  const infoPath = resolve(tmpdir(), `local-diff-${process.pid}.json`);
  try { await writeFile(infoPath, JSON.stringify({ root: canonicalRoot, port: address.port })); }
  catch (error) { clearTimeout(idleTimer); await watcher.close(); await indexWatcher?.close(); server.close(); throw error; }
  const cleanup = () => { clearTimeout(refreshTimer); clearTimeout(idleTimer); void watcher.close(); void indexWatcher?.close(); void unlink(infoPath).catch(() => {}); };
  server.once('close', cleanup);
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  server.once('close', () => { process.off('SIGINT', shutdown); process.off('SIGTERM', shutdown); });
  console.log(`[local-diff] listening at http://127.0.0.1:${address.port} (root ${canonicalRoot})`);
  resetIdleTimer();
  return server;
}

if (process.argv[1] && /(?:^|[\\/])server\.js$/.test(process.argv[1])) void startServer();
