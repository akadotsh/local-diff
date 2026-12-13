declare module "@pierre/diffs/worker/worker.js?worker" {
  const DiffsWorker: { new (options?: { name?: string }): Worker };
  export default DiffsWorker;
}
