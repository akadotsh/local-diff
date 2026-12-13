/// <reference path="./vite-env.d.ts" />
import React, { useState } from "react";
import * as PierreDiffsReact from "@pierre/diffs/react";
import * as PierreWorker from "@pierre/diffs/worker";
import * as DiffsWorkerModule from "@pierre/diffs/worker/worker.js?worker";
import type {
  WorkerInitializationRenderOptions,
  WorkerPoolManager,
  WorkerPoolOptions,
} from "@pierre/diffs/worker";
import {
  clampWorkerPoolSize,
  MAX_WORKER_POOL_SIZE,
  MIN_WORKER_POOL_SIZE,
  WORKER_AST_CACHE_SIZE,
} from "./workerPoolConfig";

export {
  clampWorkerPoolSize,
  MAX_WORKER_POOL_SIZE,
  MIN_WORKER_POOL_SIZE,
  WORKER_AST_CACHE_SIZE,
};

export function createWorkerInstance(): Worker {
  const WorkerConstructor = DiffsWorkerModule.default;
  if (typeof WorkerConstructor === "function") {
    return new WorkerConstructor({ name: "local-diff-shiki" });
  }
  return new Worker(new URL("@pierre/diffs/worker/worker.js", import.meta.url), {
    type: "module",
    name: "local-diff-shiki",
  });
}

export function createWorkerPoolOptions(hardwareConcurrency?: number): WorkerPoolOptions {
  const concurrency = hardwareConcurrency ?? (typeof navigator !== "undefined" ? navigator.hardwareConcurrency : undefined);
  return {
    workerFactory: createWorkerInstance,
    poolSize: clampWorkerPoolSize(concurrency),
    totalASTLRUCacheSize: WORKER_AST_CACHE_SIZE,
  };
}

export function getSharedWorkerPool(
  highlighterOptions: WorkerInitializationRenderOptions,
): WorkerPoolManager | undefined {
  if (typeof window === "undefined" || typeof Worker === "undefined") return undefined;
  if (typeof PierreWorker.getOrCreateWorkerPoolSingleton !== "function") return undefined;
  return PierreWorker.getOrCreateWorkerPoolSingleton({
    poolOptions: createWorkerPoolOptions(),
    highlighterOptions,
  });
}

export function SharedWorkerPoolProvider({
  highlighterOptions,
  children,
}: {
  highlighterOptions: WorkerInitializationRenderOptions;
  children: React.ReactNode;
}) {
  const [pool] = useState(() => getSharedWorkerPool(highlighterOptions));
  const Context = PierreDiffsReact.WorkerPoolContext;
  if (!Context) return <>{children}</>;
  return <Context.Provider value={pool}>{children}</Context.Provider>;
}
