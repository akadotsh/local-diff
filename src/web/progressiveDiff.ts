import { utf8ByteLength } from "../shared/autoCollapse.js";
import { contentHash, extractPatchIndexShas } from "../shared/cacheKey.js";
import type { DiffFileSummary } from "../shared/diffSummary.js";
import { patchFileName, patchLineTotals } from "../shared/review.js";

export type NormalizedDiffView = {
  files: DiffFileSummary[];
  fileNames: string[];
  inlinePatches: Record<string, string>;
  totals: { added: number; deleted: number };
};

export function normalizeDiffPayload(data: unknown): NormalizedDiffView {
  if (!data || typeof data !== "object") {
    return { files: [], fileNames: [], inlinePatches: {}, totals: { added: 0, deleted: 0 } };
  }
  const record = data as {
    files?: DiffFileSummary[];
    totals?: { added?: number; deleted?: number };
    patch?: string;
  };
  if (Array.isArray(record.files)) {
    const files = record.files;
    const fileNames = files.map(file => file.name);
    let added = 0;
    let deleted = 0;
    if (typeof record.totals?.added === "number" && typeof record.totals?.deleted === "number") {
      added = record.totals.added;
      deleted = record.totals.deleted;
    } else {
      for (const file of files) {
        added += file.added;
        deleted += file.deleted;
      }
    }
    return { files, fileNames, inlinePatches: {}, totals: { added, deleted } };
  }

  const patch = typeof record.patch === "string" ? record.patch : "";
  if (!patch) {
    return { files: [], fileNames: [], inlinePatches: {}, totals: { added: 0, deleted: 0 } };
  }
  const splitFiles = patch
    .split(/(?=^diff --git )/m)
    .filter(chunk => chunk.startsWith("diff --git "));
  const inlinePatches: Record<string, string> = Object.create(null);
  const files: DiffFileSummary[] = splitFiles.map(raw => {
    const name = patchFileName(raw);
    const counts = patchLineTotals(raw);
    const shas = extractPatchIndexShas(raw);
    inlinePatches[name] = raw;
    return {
      name,
      added: counts.added,
      deleted: counts.deleted,
      patchBytes: utf8ByteLength(raw),
      ...(shas.oldSha ? { oldSha: shas.oldSha } : {}),
      ...(shas.newSha ? { newSha: shas.newSha } : {}),
      signature: `inline:${contentHash(raw)}`,
    };
  });
  return {
    files,
    fileNames: files.map(file => file.name),
    inlinePatches,
    totals: patchLineTotals(patch),
  };
}

export type PatchFetchPriority = "high" | "normal";

export type PatchFetchRequest = {
  key: string;
  mode: string;
  ignoreWhitespace: boolean;
  path: string;
  oldPath?: string;
  signature: string;
};

type QueuedTask = {
  request: PatchFetchRequest;
  promise: Promise<string>;
  resolve: (patch: string) => void;
  reject: (error: unknown) => void;
};

export function createPatchLoadCoordinator(
  fetcher: (request: PatchFetchRequest, signal: AbortSignal) => Promise<string>,
  maxConcurrency = 4,
) {
  let controller = new AbortController();
  let activeCount = 0;
  const queued: QueuedTask[] = [];
  const inFlight = new Map<string, Promise<string>>();

  const pump = () => {
    while (activeCount < maxConcurrency && queued.length > 0) {
      const next = queued.shift()!;
      const signal = controller.signal;
      if (signal.aborted) {
        inFlight.delete(next.request.key);
        next.reject(new DOMException("Aborted", "AbortError"));
        continue;
      }
      activeCount++;
      fetcher(next.request, signal)
        .then(
          result => next.resolve(result),
          error => next.reject(error),
        )
        .finally(() => {
          inFlight.delete(next.request.key);
          activeCount = Math.max(0, activeCount - 1);
          pump();
        });
    }
  };

  return {
    request(request: PatchFetchRequest, priority: PatchFetchPriority = "normal"): Promise<string> {
      const existing = inFlight.get(request.key);
      if (existing) {
        if (priority === "high") {
          const queuedIdx = queued.findIndex(item => item.request.key === request.key);
          if (queuedIdx >= 0) {
            const [item] = queued.splice(queuedIdx, 1);
            queued.unshift(item);
          }
        }
        return existing;
      }

      let resolveTask!: (patch: string) => void;
      let rejectTask!: (error: unknown) => void;
      const promise = new Promise<string>((resolve, reject) => {
        resolveTask = resolve;
        rejectTask = reject;
      });
      const task: QueuedTask = {
        request,
        promise,
        resolve: resolveTask,
        reject: rejectTask,
      };
      inFlight.set(request.key, promise);
      // During a fast drag the latest destination supersedes earlier viewport requests.
      if (priority === "high") queued.unshift(task);
      else queued.push(task);
      pump();
      return promise;
    },
    reset() {
      controller.abort();
      controller = new AbortController();
      while (queued.length > 0) {
        const task = queued.shift()!;
        inFlight.delete(task.request.key);
        task.reject(new DOMException("Aborted", "AbortError"));
      }
      inFlight.clear();
    },
  };
}
