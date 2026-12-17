import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.window = {};
const { renamed, samePath } = await import("../src/paths.js");

test("a typed title keeps the file's extension", () => {
  assert.equal(renamed("notes.md", "Plan"), "Plan.md");
  assert.equal(renamed("notes.md", "Plan.md"), "Plan.md");
  assert.equal(renamed("notes.markdown", "Plan.md"), "Plan.markdown");
  assert.equal(renamed("notes.txt", "  v1.2 "), "v1.2.txt");
  assert.equal(renamed("README", "README.old"), "README.old");
  assert.equal(renamed("notes.md", "  "), null);
  assert.equal(renamed("notes.md", ".md"), null);
});

test("accents compare equal however they are stored", () => {
  assert.ok(samePath("/a/café.md", "/a/café.md"));
  assert.ok(!samePath(null, null));
});
