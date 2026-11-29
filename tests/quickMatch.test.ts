import assert from "node:assert/strict";
import test from "node:test";
import { quickMatch } from "../src/web/quickMatch.js";

test("file finder ranks filenames before paths and supports fuzzy queries", () => {
  assert.equal(quickMatch("src/Explorer.tsx", "  EXPLORER  "), 0);
  assert.ok(quickMatch("src/Explorer.tsx", "expl") < quickMatch("explorer/main.tsx", "expl"));
  assert.ok(quickMatch("src/Explorer.tsx", "expl") < quickMatch("src/Example.tsx", "expl"));
  assert.ok(Number.isFinite(quickMatch("src/web/QuickSwitcher.tsx", "swqsw")));
  assert.equal(quickMatch("src/main.tsx", "missing"), Infinity);
  assert.equal(quickMatch("src/main.tsx", "xx"), Infinity);
  assert.equal(quickMatch("日本語/画面.tsx", "画面"), 0);
  assert.equal(quickMatch("src/main.tsx", ""), 0);
});
