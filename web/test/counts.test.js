import { test } from "node:test";
import assert from "node:assert/strict";
import { countAll } from "../src/counts.js";

test("a document's counts", () => {
  assert.deepEqual(countAll("A heading\nIt's one sentence. Is this another? Yes!\n\n"), { words: 9, characters: 49, sentences: 4, reading: 1, speaking: 1 });
  assert.deepEqual(countAll("\n"), { words: 0, characters: 0, sentences: 0, reading: 0, speaking: 0 });
  assert.equal(countAll("Version 1.5 is out. See example.com for more.").sentences, 2);
  assert.deepEqual([countAll("word ".repeat(1000))].map((c) => [c.reading, c.speaking]), [[4, 7]]);
});
