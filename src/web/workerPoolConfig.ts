export const MIN_WORKER_POOL_SIZE = 2;
export const MAX_WORKER_POOL_SIZE = 4;
export const WORKER_AST_CACHE_SIZE = 256;

export function clampWorkerPoolSize(hardwareConcurrency?: number): number {
  const detected = typeof hardwareConcurrency === "number" && Number.isFinite(hardwareConcurrency) && hardwareConcurrency > 0
    ? Math.floor(hardwareConcurrency)
    : MIN_WORKER_POOL_SIZE;
  return Math.max(MIN_WORKER_POOL_SIZE, Math.min(MAX_WORKER_POOL_SIZE, detected));
}
