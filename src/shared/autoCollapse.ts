import { patchLineTotals } from './review.js';

export const AUTO_COLLAPSE_LINE_THRESHOLD = 400;
export const AUTO_COLLAPSE_BYTE_THRESHOLD = 20 * 1024;
export const MINIFIED_LINE_LENGTH_THRESHOLD = 1000;

const LOCKFILE_BASENAMES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'cargo.lock',
  'gemfile.lock',
  'poetry.lock',
  'uv.lock',
  'composer.lock',
  'pipfile.lock',
  'go.sum',
  'flake.lock',
  'podfile.lock',
  'packages.lock.json',
]);

const MINIFIED_PATH_PATTERN = /\.(?:min\.(?:[cm]?js|css)|bundle\.[cm]?js|(?:[cm]?js|css|d\.ts)\.map)$/i;
const BUNDLE_CANDIDATE_EXT_PATTERN = /\.(?:[cm]?js|css)$/i;

export type AutoCollapseKind = 'lockfile' | 'minified' | 'large-lines' | 'large-bytes';

export type AutoCollapseReason = {
  kind: AutoCollapseKind;
  label: string;
};

export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

export function isLockfilePath(filePath: string): boolean {
  const base = (filePath.split('/').pop() || filePath).toLowerCase();
  return LOCKFILE_BASENAMES.has(base);
}

export function isMinifiedBundlePath(filePath: string): boolean {
  return MINIFIED_PATH_PATTERN.test(filePath);
}

export function hasMinifiedPatchLines(filePath: string, patch: string): boolean {
  if (!BUNDLE_CANDIDATE_EXT_PATTERN.test(filePath) || patch.length <= MINIFIED_LINE_LENGTH_THRESHOLD) {
    return false;
  }
  let inHunk = false;
  let start = 0;
  while (start < patch.length) {
    let end = patch.indexOf('\n', start);
    if (end < 0) end = patch.length;
    const first = patch.charCodeAt(start);
    if (first === 64 /* @ */ && patch.startsWith('@@ -', start)) {
      inHunk = true;
    } else if (inHunk) {
      if (first === 43 /* + */ || first === 45 /* - */ || first === 32 /* space */) {
        if (end - start - 1 > MINIFIED_LINE_LENGTH_THRESHOLD) return true;
      } else if (first !== 92 /* \ */) {
        inHunk = false;
      }
    }
    start = end + 1;
  }
  return false;
}

function formatKilobytes(bytes: number): string {
  const kb = bytes / 1024;
  return kb >= 100 ? `${Math.round(kb)} KB` : `${kb.toFixed(1).replace(/\.0$/, '')} KB`;
}

export function detectAutoCollapse(input: {
  fileName: string;
  added?: number;
  deleted?: number;
  patchBytes?: number;
  patch?: string;
}): AutoCollapseReason | null {
  const { fileName, patch } = input;
  if (isLockfilePath(fileName)) {
    return { kind: 'lockfile', label: 'Lockfile' };
  }
  if (isMinifiedBundlePath(fileName) || (patch && hasMinifiedPatchLines(fileName, patch))) {
    return { kind: 'minified', label: 'Minified bundle' };
  }
  let changedLines: number | undefined;
  if (typeof input.added === 'number' && typeof input.deleted === 'number') {
    changedLines = input.added + input.deleted;
  } else if (patch) {
    const totals = patchLineTotals(patch);
    changedLines = totals.added + totals.deleted;
  }
  if (changedLines !== undefined && changedLines > AUTO_COLLAPSE_LINE_THRESHOLD) {
    return { kind: 'large-lines', label: `Large diff (${changedLines.toLocaleString('en-US')} lines)` };
  }
  const bytes = input.patchBytes ?? (patch ? utf8ByteLength(patch) : undefined);
  if (bytes !== undefined && bytes > AUTO_COLLAPSE_BYTE_THRESHOLD) {
    return { kind: 'large-bytes', label: `Large diff (${formatKilobytes(bytes)})` };
  }
  return null;
}
