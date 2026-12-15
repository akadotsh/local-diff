/// <reference types="vite/client" />
import manifest from "material-icon-theme/dist/material-icons.json";
import type { FileTreeIconConfig } from "@pierre/trees";

const sources = import.meta.glob<string>([
  "/node_modules/material-icon-theme/icons/*.svg",
  "!/node_modules/material-icon-theme/icons/folder*.svg",
], { query: "?raw", import: "default" });
const fileNames: Record<string, string> = manifest.fileNames;
const extensions: Record<string, string> = manifest.fileExtensions;
const definitions: Record<string, { iconPath: string }> = manifest.iconDefinitions;

const symbolCache = new Map<string, Promise<string>>();
const imageCache = new Map<string, Promise<string>>();

function loadImage(name: string): Promise<string> {
  const cached = imageCache.get(name);
  if (cached) return cached;
  const file = definitions[name].iconPath.split("/").at(-1);
  const pending = sources[`/node_modules/material-icon-theme/icons/${file}`]().then(
    svg => `data:image/svg+xml,${encodeURIComponent(svg)}`,
  );
  imageCache.set(name, pending);
  pending.catch(() => { if (imageCache.get(name) === pending) imageCache.delete(name); });
  return pending;
}

export function materialFileIcon(path: string): Promise<string> {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (fileNames[name]) return loadImage(fileNames[name]);
  let dot = name.indexOf(".");
  while (dot >= 0) {
    const icon = extensions[name.slice(dot + 1)];
    if (icon) return loadImage(icon);
    dot = name.indexOf(".", dot + 1);
  }
  return loadImage(manifest.file);
}

function loadSymbol(name: string): Promise<string> {
  const cached = symbolCache.get(name);
  if (cached) return cached;
  const pending = loadImage(name).then(
    // Image context preserves each upstream SVG's viewBox and isolates internal IDs.
    url => `<symbol id="material-${name}" viewBox="0 0 16 16"><image width="16" height="16" href="${url}" /></symbol>`,
  );
  symbolCache.set(name, pending);
  pending.catch(() => {
    if (symbolCache.get(name) === pending) symbolCache.delete(name);
  });
  return pending;
}

export async function materialIcons(paths: readonly string[]): Promise<FileTreeIconConfig> {
  const byFileName: Record<string, string> = Object.create(null);
  const byFileExtension: Record<string, string> = Object.create(null);
  const seenNames = new Set<string>();
  const names = new Set<string>([manifest.file]);
  for (const path of paths) {
    const slash = path.lastIndexOf("/");
    const name = (slash >= 0 ? path.slice(slash + 1) : path).toLowerCase();
    if (seenNames.has(name)) continue;
    seenNames.add(name);
    const exactIcon = fileNames[name];
    if (exactIcon) {
      byFileName[name] = `material-${exactIcon}`;
      names.add(exactIcon);
      continue;
    }
    let dot = name.indexOf(".");
    while (dot >= 0) {
      const ext = name.slice(dot + 1);
      const extIcon = extensions[ext];
      if (extIcon) {
        byFileExtension[ext] = `material-${extIcon}`;
        names.add(extIcon);
        break;
      }
      dot = name.indexOf(".", dot + 1);
    }
  }
  const symbols = await Promise.all([...names].map(loadSymbol));
  return {
    set: "none",
    byFileName,
    byFileExtension,
    remap: { "file-tree-icon-file": `material-${manifest.file}` },
    spriteSheet: `<svg xmlns="http://www.w3.org/2000/svg" data-icon-sprite aria-hidden="true" width="0" height="0">${symbols.join("")}</svg>`,
  };
}
