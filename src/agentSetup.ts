import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { packageRoot, standaloneVersion } from './upgrade.js';

export type AgentSetupOptions = boolean | { dryRun?: boolean; force?: boolean };

export async function setupAgents(
  options: AgentSetupOptions = false,
  home = homedir(),
  root = standaloneVersion === undefined ? packageRoot : dirname(process.execPath),
) {
  const dryRun = typeof options === 'boolean' ? options : Boolean(options.dryRun);
  const force = typeof options === 'boolean' ? false : Boolean(options.force);
  const skill = await readFile(join(root, 'skills/local-diff/SKILL.md'), 'utf8');
  const directories = [join(home, '.agents/skills')];
  for (const folder of ['.claude', '.cursor', '.gemini']) {
    try {
      if ((await stat(join(home, folder))).isDirectory()) directories.push(join(home, folder, 'skills'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  const reports: string[] = [];
  for (const directory of directories) {
    const path = join(directory, 'local-diff/SKILL.md');
    if (dryRun) {
      reports.push(`${force ? 'Update/install' : 'Check/install'} skill: ${path}`);
      continue;
    }
    await mkdir(dirname(path), { recursive: true });
    if (force) {
      await writeFile(path, skill);
      reports.push(`Installed: ${path}`);
      continue;
    }
    try {
      // Existing skills may contain the person's edits; preserve them unless --force is passed.
      await writeFile(path, skill, { flag: 'wx' });
      reports.push(`Installed: ${path}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      reports.push(`Kept existing skill: ${path}`);
    }
  }
  return reports.join('\n');
}
