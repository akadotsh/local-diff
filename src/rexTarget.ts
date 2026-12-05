import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const execute = async (name: string, args: string[]) => (await exec(name, args, { encoding: 'utf8', timeout: 3000 })).stdout;

export async function discoverRexTarget(run = execute, pid = process.pid): Promise<{ session: string; block?: string } | undefined> {
  const [processes, listing] = await Promise.all([
    run('ps', ['-axo', 'pid=,ppid=,comm=']),
    run('rex', ['--autostart=false', 'ls', '--json']),
  ]);
  const parents = new Map(processes.trim().split('\n').map(line => {
    const [child, parent, ...command] = line.trim().split(/\s+/);
    return [Number(child), { pid: Number(parent), shared: command.join(' ').includes('app-server-daemon') }] as const;
  }));
  const ancestors = new Map<number, number>();
  while (pid > 1 && !ancestors.has(pid)) {
    // A shared daemon's ancestors can belong to a different agent pane.
    if (parents.get(pid)?.shared) break;
    ancestors.set(pid, ancestors.size);
    pid = parents.get(pid)?.pid ?? 0;
  }
  const { sessions } = JSON.parse(listing) as { sessions: { session_id: string }[] };
  const inspected = await Promise.all(sessions.map(async ({ session_id: session }) => {
    const { blocks } = JSON.parse(await run('rex', ['block', 'ls', '-s', session, '--json'])) as { blocks: { block_id: string; creator_name?: string }[] };
    return Promise.all(blocks.filter(block => block.creator_name === 'com.superlogical.terminal').map(async ({ block_id: block }) => {
      try {
        const { foreground } = JSON.parse(await run('rex', ['block', 'call', '-s', session, '-b', block, 'process'])) as { foreground?: { pid?: number } };
        const rank = foreground?.pid === undefined ? undefined : ancestors.get(foreground.pid);
        return rank === undefined ? undefined : { session, block, rank };
      } catch {
        // Panes can exit while discovery is running.
        return undefined;
      }
    }));
  }));
  const matches = inspected.flat().filter(match => match !== undefined).sort((a, b) => a.rank - b.rank);
  if (!matches.length) return sessions.length === 1 ? { session: sessions[0].session_id } : undefined;
  if (matches[0].rank === matches[1]?.rank) return undefined;
  return { session: matches[0].session, block: matches[0].block };
}
