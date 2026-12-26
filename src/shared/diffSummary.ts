import { isValidGitBlobSha } from './cacheKey.js';

export const MAX_PATCH_BATCH_SIZE = 32;

export type DiffFileSummary = {
  name: string;
  oldPath?: string;
  added: number;
  deleted: number;
  binary?: true;
  untracked?: true;
  patchBytes?: number;
  patch?: string;
  oldSha?: string;
  newSha?: string;
  signature: string;
};

export type DiffSummaryTotals = {
  filesChanged: number;
  added: number;
  deleted: number;
};

export type DiffSummaryResponse = {
  app: 'local-diff';
  root: string;
  branch: string;
  checkpoint?: { createdAt: number | null; unavailable: boolean };
  shortstat: string;
  totals: DiffSummaryTotals;
  files: DiffFileSummary[];
  statuses: Record<string, string>;
  session: string | null;
};

type RawDiffMeta = {
  oldMode: string;
  newMode: string;
  oldSha?: string;
  newSha?: string;
  statusCode: string;
  oldPath?: string;
};

const LEADING_COMMIT_LINE = /^[0-9a-f]{40,64}\r?\n/i;
const RAW_HEADER_PATTERN = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z]\d*)$/i;
const NUMSTAT_INLINE_PATTERN = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/;
const SHORTSTAT_PATTERN = /^\s*(\d+) files? changed(?:,\s*(\d+) insertions?\(\+\))?(?:,\s*(\d+) deletions?\(-\))?\s*$/;

export function parseShortstatTotals(shortstat: string): DiffSummaryTotals | null {
  const match = shortstat.trim().match(/^(\d+) files? changed(?:,\s*(\d+) insertions?\(\+\))?(?:,\s*(\d+) deletions?\(-\))?$/);
  if (!match) return null;
  return {
    filesChanged: Number(match[1]),
    added: match[2] ? Number(match[2]) : 0,
    deleted: match[3] ? Number(match[3]) : 0,
  };
}

export function formatShortstat(totals: DiffSummaryTotals): string {
  if (totals.filesChanged === 0) return '';
  const parts = [`${totals.filesChanged} ${totals.filesChanged === 1 ? 'file' : 'files'} changed`];
  if (totals.added > 0) parts.push(`${totals.added} ${totals.added === 1 ? 'insertion' : 'insertions'}(+)`);
  if (totals.deleted > 0) parts.push(`${totals.deleted} ${totals.deleted === 1 ? 'deletion' : 'deletions'}(-)`);
  return parts.join(', ');
}

/**
 * Parses NUL-delimited (`-z`) output from `git diff-tree`, `git diff-index`,
 * `git diff-files`, or `git diff` invoked with `--raw --numstat --shortstat -z`.
 */
export function parseGitDiffStatZ(output: string): {
  files: Omit<DiffFileSummary, 'signature'>[];
  shortstat: string;
  totals: DiffSummaryTotals;
} {
  if (!output) {
    return { files: [], shortstat: '', totals: { filesChanged: 0, added: 0, deleted: 0 } };
  }
  const normalized = output.replace(LEADING_COMMIT_LINE, '');
  const tokens = normalized.split('\0');
  const rawByPath = new Map<string, RawDiffMeta>();
  const files: Omit<DiffFileSummary, 'signature'>[] = [];
  let shortstat = '';

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;

    if (token.charCodeAt(0) === 58 /* : */) {
      const rawMatch = token.match(RAW_HEADER_PATTERN);
      if (rawMatch) {
        const statusCode = rawMatch[5];
        const kind = statusCode[0];
        let oldPath: string | undefined;
        let path: string;
        if (kind === 'R' || kind === 'C') {
          oldPath = tokens[++i] || '';
          path = tokens[++i] || '';
        } else {
          path = tokens[++i] || '';
        }
        if (path) {
          rawByPath.set(path, {
            oldMode: rawMatch[1],
            newMode: rawMatch[2],
            oldSha: isValidGitBlobSha(rawMatch[3]) ? rawMatch[3] : undefined,
            newSha: isValidGitBlobSha(rawMatch[4]) ? rawMatch[4] : undefined,
            statusCode,
            oldPath,
          });
        }
        continue;
      }
    }

    const trimmedLine = token.replace(/^\r?\n/, '');
    if (SHORTSTAT_PATTERN.test(trimmedLine)) {
      shortstat = trimmedLine.trim();
      continue;
    }

    const numstatMatch = trimmedLine.match(NUMSTAT_INLINE_PATTERN);
    if (numstatMatch) {
      const rawAdded = numstatMatch[1];
      const rawDeleted = numstatMatch[2];
      const inlinePath = numstatMatch[3];
      let oldPath: string | undefined;
      let path: string;
      if (inlinePath === '') {
        oldPath = tokens[++i] || '';
        path = tokens[++i] || '';
      } else {
        path = inlinePath;
      }
      if (!path) continue;
      const binary = rawAdded === '-' || rawDeleted === '-';
      const added = binary ? 0 : Number(rawAdded);
      const deleted = binary ? 0 : Number(rawDeleted);
      const meta = rawByPath.get(path);
      const resolvedOldPath = oldPath ?? meta?.oldPath;
      files.push({
        name: path,
        ...(resolvedOldPath && resolvedOldPath !== path ? { oldPath: resolvedOldPath } : {}),
        added,
        deleted,
        ...(binary ? { binary: true as const } : {}),
        ...(meta?.oldSha ? { oldSha: meta.oldSha } : {}),
        ...(meta?.newSha ? { newSha: meta.newSha } : {}),
      });
    }
  }

  let addedTotal = 0;
  let deletedTotal = 0;
  for (const file of files) {
    addedTotal += file.added;
    deletedTotal += file.deleted;
  }
  const parsedShort = shortstat ? parseShortstatTotals(shortstat) : null;
  const totals: DiffSummaryTotals = {
    filesChanged: files.length,
    added: parsedShort ? parsedShort.added : addedTotal,
    deleted: parsedShort ? parsedShort.deleted : deletedTotal,
  };
  return {
    files,
    shortstat: shortstat || formatShortstat(totals),
    totals,
  };
}
