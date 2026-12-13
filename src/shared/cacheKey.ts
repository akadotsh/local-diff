const GIT_OBJECT_SHA_PATTERN = /^[0-9a-f]{7,64}$/i;
const ALL_ZEROS_PATTERN = /^0+$/;

export function isValidGitBlobSha(sha: string | undefined | null): sha is string {
  return typeof sha === 'string' && GIT_OBJECT_SHA_PATTERN.test(sha) && !ALL_ZEROS_PATTERN.test(sha);
}

/**
 * Deterministic 64-bit content hash (dual 32-bit FNV-1a/Murmur-mixed rounds + length)
 * for synchronous browser and server cache keys when a Git blob SHA is unavailable.
 */
export function contentHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const lo = (h1 >>> 0).toString(16).padStart(8, '0');
  const hi = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${text.length.toString(36)}-${hi}${lo}`;
}

export function extractPatchIndexShas(patch: string): { oldSha?: string; newSha?: string } {
  const match = patch.match(/^index ([0-9a-f]{7,64})\.\.([0-9a-f]{7,64})(?: \d+)?$/m);
  if (!match) return {};
  return {
    oldSha: isValidGitBlobSha(match[1]) ? match[1] : undefined,
    newSha: isValidGitBlobSha(match[2]) ? match[2] : undefined,
  };
}

export function fileCacheKey(name: string, contents: string, blobSha?: string | null): string {
  const key = isValidGitBlobSha(blobSha) ? `sha:${blobSha}` : `hash:${contentHash(contents)}`;
  return `file:${name}:${key}`;
}

export function diffCacheKey(params: {
  name: string;
  oldName?: string;
  patch: string;
  oldSha?: string | null;
  newSha?: string | null;
  ignoreWhitespace?: boolean;
}): string {
  const wsFlag = params.ignoreWhitespace ? ':w1' : ':w0';
  const nameKey = params.oldName && params.oldName !== params.name
    ? `${params.oldName}->${params.name}`
    : params.name;
  const parsed = (!isValidGitBlobSha(params.oldSha) && !isValidGitBlobSha(params.newSha))
    ? extractPatchIndexShas(params.patch)
    : undefined;
  const oldSha = isValidGitBlobSha(params.oldSha) ? params.oldSha : parsed?.oldSha;
  const newSha = isValidGitBlobSha(params.newSha) ? params.newSha : parsed?.newSha;
  const isNewFile = /^new file mode /m.test(params.patch) || /^--- \/dev\/null$/m.test(params.patch);
  const isDeletedFile = /^deleted file mode /m.test(params.patch) || /^\+\+\+ \/dev\/null$/m.test(params.patch);

  if (oldSha && newSha) {
    return `diff:${nameKey}${wsFlag}:sha:${oldSha}..${newSha}`;
  }
  if (isNewFile && newSha) {
    return `diff:${nameKey}${wsFlag}:sha:new..${newSha}`;
  }
  if (isDeletedFile && oldSha) {
    return `diff:${nameKey}${wsFlag}:sha:${oldSha}..deleted`;
  }
  return `diff:${nameKey}${wsFlag}:hash:${contentHash(params.patch)}`;
}
