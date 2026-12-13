import * as PierreDiffs from "@pierre/diffs";
import type { FileDiffMetadata } from "@pierre/diffs";
import { patchFileName } from "../shared/review.js";

export function parsePatchWithCacheKey(patch: string, cacheKey?: string, fallbackName = "unknown"): FileDiffMetadata {
  if (patch.trim()) {
    if (typeof PierreDiffs.processFile === "function") {
      const parsed = PierreDiffs.processFile(patch, { cacheKey });
      if (parsed) return parsed;
    }
    if (typeof PierreDiffs.getSingularPatch === "function") {
      const fallback = PierreDiffs.getSingularPatch(patch);
      if (cacheKey) fallback.cacheKey = cacheKey;
      return fallback;
    }
  }
  return {
    name: patch.trim() ? patchFileName(patch) : fallbackName,
    type: "change",
    hunks: [],
    splitLineCount: 0,
    unifiedLineCount: 0,
    isPartial: true,
    deletionLines: [],
    additionLines: [],
    deletionCharacterCount: 0,
    additionCharacterCount: 0,
    cacheKey,
  };
}
