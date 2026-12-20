import { test } from "node:test";
import assert from "node:assert/strict";
import { Transform } from "prosemirror-transform";
import { parseMarkdown, serializeDoc } from "../src/markdown.js";
import { schema } from "../src/schema.js";
import { sourceOffset, canvasSelection } from "../src/cursor.js";

// Where "‸" stands in the Markdown, carried to the canvas and back.
const there = (marked) => {
  const at = marked.indexOf("‸");
  const text = marked.replace("‸", "");
  const { doc, gen } = parseMarkdown(text);
  const sel = canvasSelection(doc, gen, text, at);
  const back = sourceOffset(doc, gen, text, sel.head);
  return { text, doc, gen, sel, back, at, char: doc.textBetween(sel.head, Math.min(sel.head + 1, doc.content.size)) };
};

test("the cursor keeps its place between the views", () => {
  for (const marked of [
    "# Title\n\nSome *em‸ph* text.\n",
    "## Chapter 0\n\nText\n\n## Chap‸ter 1\n\nMore\n",
    "- one\n- two\n  - th‸ree\n",
    "> quoted\n> line ‸two\n",
    "| a | b |\n| - | - |\n| 1 | t‸wo |\n",
    "```js\nconst s = 1;\nlet ‸x;\n```\n",
    "Text with **bold‸** end\n",
    "A &amp; B \\* c‸d\n",
    "1. a\n\n   para‸graph\n2. b\n",
    "Line one  \nline t‸wo\n",
  ]) {
    const { back, at } = there(marked);
    assert.equal(back, at, marked);
  }
});

test("the cursor lands on the same letter", () => {
  assert.equal(there("Some *em‸ph* text.\n").char, "p");
  assert.equal(there("- one\n- two\n  - th‸ree\n").char, "r");
  assert.equal(there("| a | b |\n| - | - |\n| 1 | t‸wo |\n").char, "w");
});

test("the canvas cursor goes to the place in an edited document", () => {
  const { doc, gen } = parseMarkdown("# A\n\nfirst\n\n## B\n\nsecond\n");
  const tr = new Transform(doc).insert(4, schema.text("XYZ "));
  const text = serializeDoc(tr.doc, gen);
  let head = null;
  tr.doc.descendants((node, pos) => {
    if (head === null && node.isText && node.text === "second") head = pos + 3;
  });
  assert.equal(text.slice(sourceOffset(tr.doc, gen, text, head)), "ond\n");
});

test("not for text the canvas didn't write", () => {
  const { doc, gen } = parseMarkdown("one\n");
  assert.equal(sourceOffset(doc, gen, "two\n", 1), null);
});

test("a selection keeps to the text, inside its marks and links", () => {
  const select = (text, word) => {
    const { doc, gen } = parseMarkdown(text);
    let at = null;
    doc.descendants((node, pos) => {
      if (at === null && node.isText && node.text.includes(word)) at = pos + node.text.indexOf(word);
    });
    return text.slice(sourceOffset(doc, gen, text, at, true), sourceOffset(doc, gen, text, at + word.length));
  };
  assert.equal(select("This is **bold** text\n", "bold"), "bold");
  assert.equal(select("A [foo](http://example.com)here\n", "here"), "here");
  assert.equal(select("Some `code` here\n", "code"), "code");
});

test("code is matched letter for letter, entities and all", () => {
  const { char } = there('```js\nconst ‸html = "&amp;";\n```\n');
  assert.equal(char, "h");
  const { back, at } = there('```js\nconst html = "&am‸p;";\n```\n');
  assert.equal(back, at);
});

test("only the block with the cursor is looked at", () => {
  let s = "";
  for (let i = 0; i < 4500; i++) s += `## Section ${i}\n\n` + "Paragraph with some *words* in it, long enough to count for something here.\n\n".repeat(9);
  const { doc, gen } = parseMarkdown(s);
  const t = performance.now();
  assert.equal(sourceOffset(doc, gen, s, 4), 6);
  assert.ok(performance.now() - t < 100, `${Math.round(performance.now() - t)} ms`);
});
