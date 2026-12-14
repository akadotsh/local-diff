import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("Material icon sprite sheet has zero intrinsic size so it cannot shrink the virtualized file tree", async () => {
  const materialIconsSource = await readFile("src/web/materialIcons.ts", "utf8");
  const explorerSource = await readFile("src/web/Explorer.tsx", "utf8");

  assert.match(materialIconsSource, /<svg[^>]*\bwidth="0"/);
  assert.match(materialIconsSource, /<svg[^>]*\bheight="0"/);
  assert.match(materialIconsSource, /<svg[^>]*\baria-hidden="true"/);
  assert.match(explorerSource, /:host\s*>\s*svg\s*\{[^}]*position:\s*absolute/);
});

test("Explorer file tree suppresses the focus ring outline on pointer clicks", async () => {
  const explorerSource = await readFile("src/web/Explorer.tsx", "utf8");
  const globalCss = await readFile("src/web/style.css", "utf8");

  assert.match(
    explorerSource,
    /\[data-type="item"\]:not\(:focus-visible\)::before\s*\{[^}]*outline:\s*none/,
  );
  assert.match(
    globalCss,
    /:root\[data-focus-source="pointer"\]\s+\.repository-tree[\s\S]*--trees-focus-ring-width-override:\s*0px/,
  );
});
