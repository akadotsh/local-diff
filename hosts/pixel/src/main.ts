import { createRequire } from "node:module";
import type { WebViewHandle } from "@zenbu-labs/pixel";
import { viewerURL } from "./url.js";
import { installTreeCompatibility } from "./tree-compat.js";
import { zoomForKey } from "./zoom.js";
import { configureTerminal } from "./terminal.js";

try {
  configureTerminal(process.env);
} catch (error) {
  // Pixel redirects Electron's stderr to its log; show launch failures in the terminal.
  process.stdout.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
// Pixel's Electron bootstrap loads this ESM entry with synchronous require(), which forbids top-level await.
const { createRoot } = createRequire(import.meta.url)("@zenbu-labs/pixel") as typeof import("@zenbu-labs/pixel");
const url = viewerURL(process.argv[2]);
let page: WebViewHandle | undefined;
let viewerZoom = 1;
const root = createRoot({
  name: "Local Diff", devtools: false,
  onResize() {
    // Pixel follows terminal font size; keep the viewer at its own chosen zoom.
    page?.webContents.setZoomFactor(viewerZoom);
  },
  onKey(event) {
    // Preserve Ctrl+C for copying selected text; reserve Ctrl+Q for closing.
    if (event.kind === "press" && event.mods.ctrl && event.key === "q") {
      root.stop(); return true;
    }
    if (page && event.kind !== "release" && !event.mods.alt && (event.mods.ctrl || event.mods.super)) {
      const next = zoomForKey(viewerZoom, event.key);
      if (next !== undefined) {
        viewerZoom = next;
        page.webContents.setZoomFactor(viewerZoom);
        return true;
      }
    }
  },
});
// Clear the old bitmap on resize so it cannot stretch into the new viewport.
page = root.loadURL(url, { persist: false, keepFrame: false, onOpenWindow: "deny" });
root.setTitle("Local Diff");
page.webContents.on("will-navigate", (event, next) => {
  if (new URL(next).origin !== new URL(url).origin) event.preventDefault();
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.once(signal, () => root.stop());
page.webContents.on("did-fail-load", (_event, code, description, _validatedURL, isMainFrame) => {
  // Ignore aborted navigations (e.g. Vite HMR / optimizeDeps reloads) and subframe failures.
  if (code === -3 || !isMainFrame) return;
  console.error(`Local Diff failed to load (${code}): ${description}`);
  root.stop(1);
});
page.webContents.on("did-finish-load", () => {
  page?.webContents.focus();
  page?.webContents.setZoomFactor(viewerZoom);
  void page?.webContents.executeJavaScript(`(${installTreeCompatibility.toString()})()`)
    .catch(error => console.error("Tree compatibility failed:", error));
});
