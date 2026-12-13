import * as PierreDiffs from "@pierre/diffs";
import type {
  DiffLib,
  FileContents,
  FileDiffMetadata,
  ParseDiffOptions,
} from "@pierre/diffs";

// Minimal valid WebAssembly module header ("\0asm" version 1) to verify synchronous WASM compilation/instantiation.
const MINIMAL_WASM_BYTES = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

export function canInstantiateWasm(
  ...args: [wasmGlobal?: typeof WebAssembly | null]
): boolean {
  const wasmGlobal = args.length > 0
    ? args[0]
    : (typeof WebAssembly === "object" ? WebAssembly : undefined);
  if (!wasmGlobal || typeof wasmGlobal.Module !== "function" || typeof wasmGlobal.Instance !== "function") {
    return false;
  }
  try {
    const mod = new wasmGlobal.Module(MINIMAL_WASM_BYTES);
    new wasmGlobal.Instance(mod);
    return true;
  } catch {
    return false;
  }
}

let cachedPreferredDiffLib: DiffLib | undefined;

export function resolvePreferredDiffLib(wasmAvailable?: boolean): DiffLib {
  if (typeof wasmAvailable === "boolean") {
    return wasmAvailable ? "@pierre/patches" : "jsdiff";
  }
  if (cachedPreferredDiffLib === undefined) {
    const supported = typeof PierreDiffs.canUseWASM === "function"
      ? canInstantiateWasm()
      : canInstantiateWasm();
    cachedPreferredDiffLib = supported ? "@pierre/patches" : "jsdiff";
  }
  return cachedPreferredDiffLib;
}

export function getClientParseDiffOptions(overrides?: ParseDiffOptions): ParseDiffOptions {
  return {
    preferredDiffLib: resolvePreferredDiffLib(),
    ...overrides,
  };
}

export function computeClientFileDiff(
  oldFile: FileContents | null,
  newFile: FileContents | null,
  options?: ParseDiffOptions,
): FileDiffMetadata {
  return PierreDiffs.parseDiffFromFile(oldFile, newFile, getClientParseDiffOptions(options));
}
