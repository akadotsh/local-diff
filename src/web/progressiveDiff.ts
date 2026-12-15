import { utf8ByteLength } from "../shared/autoCollapse.js";
import { contentHash, extractPatchIndexShas } from "../shared/cacheKey.js";
import { MAX_PATCH_BATCH_SIZE, type DiffFileSummary } from "../shared/diffSummary.js";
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
    return { files, fileNames, inlinePatches: Object.create(null), totals: { added, deleted } };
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
  patch?: string;
  untracked?: boolean;
};

type QueuedTask = {
  request: PatchFetchRequest;
  batchable: boolean;
  resolve: (patch: string) => void;
  reject: (error: unknown) => void;
};

export function createPatchLoadCoordinator(
  fetcher: (request: PatchFetchRequest, signal: AbortSignal) => Promise<string>,
  maxConcurrency = 4,
  fetchBatch?: (requests: PatchFetchRequest[], signal: AbortSignal) => Promise<(string | null)[]>,
) {
  let controller = new AbortController();
  let activeCount = 0;
  const queued: QueuedTask[] = [];
  const inFlight = new Map<string, Promise<string>>();

  let timer: ReturnType<typeof setTimeout> | undefined;

  const pump = () => {
    while (activeCount < maxConcurrency && queued.length > 0) {
      const first = queued.shift()!;
      const tasks = [first];
      const { mode, ignoreWhitespace } = first.request;
      while (first.batchable && tasks.length < MAX_PATCH_BATCH_SIZE && queued[0]?.batchable
        && queued[0].request.mode === mode && queued[0].request.ignoreWhitespace === ignoreWhitespace) {
        tasks.push(queued.shift()!);
      }
      const signal = controller.signal;
      activeCount++;
      const result = fetchBatch && tasks.length > 1
        ? fetchBatch(tasks.map(task => task.request), signal).catch(() => [])
        : fetcher(first.request, signal).then(patch => [patch]);
      result.then(patches => {
        for (const [index, task] of tasks.entries()) {
          const patch = patches?.[index];
          if (signal.aborted) task.reject(new DOMException("Aborted", "AbortError"));
          else if (typeof patch === "string") task.resolve(patch);
          else {
            // Retry missing patches or an unsupported batch endpoint under the same concurrency limit.
            task.batchable = false;
            queued.push(task);
            continue;
          }
          if (!signal.aborted) inFlight.delete(task.request.key);
        }
      }, error => {
        if (!signal.aborted) inFlight.delete(first.request.key);
        first.reject(error);
      }).finally(() => {
        activeCount--;
        pump();
      });
    }
  };

  return {
    request(request: PatchFetchRequest, priority: PatchFetchPriority = "normal"): Promise<string> {
      if (request.patch !== undefined) return Promise.resolve(request.patch);
      const existing = inFlight.get(request.key);
      if (existing) {
        if (priority === "high") {
          const queuedIdx = queued.findIndex(item => item.request.key === request.key);
          if (queuedIdx >= 0) {
            const [item] = queued.splice(queuedIdx, 1);
            item.batchable = false;
            queued.unshift(item);
            pump();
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
        batchable: Boolean(fetchBatch && priority === "normal" && !request.oldPath && !request.untracked),
        resolve: resolveTask,
        reject: rejectTask,
      };
      inFlight.set(request.key, promise);
      // During a fast drag the latest destination supersedes earlier viewport requests.
      if (priority === "high") queued.unshift(task);
      else queued.push(task);
      if (!task.batchable) pump();
      else timer ??= setTimeout(() => {
        timer = undefined;
        pump();
      }, 0);
      return promise;
    },
    reset() {
      clearTimeout(timer);
      timer = undefined;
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
