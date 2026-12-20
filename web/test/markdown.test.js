import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMarkdown, parsePasted, serializeDoc, blocksToMarkdown } from "../src/markdown.js";
import { nodes, schema } from "../src/schema.js";
import { Slice, Fragment } from "prosemirror-model";
import { Transform } from "prosemirror-transform";

const samples = [
  "# Title\n\nSome *text* with **bold** and `code`.\n",
  "Setext\n======\n\n* one\n* two\n\n1) a\n2) b\n",
  "---\ntitle: x\n---\n\n# Hi\n\n| a | b |\n|:--|--:|\n| 1 | 2 |\n",
  "Text[^1] and [ref][r].\n\n[^1]: Note.\n\n[r]: https://example.com\n",
  "- [x] done\n- [ ] todo\n\n```js\nconst a = 1\n```\n\n<div>html</div>\n",
  "No trailing newline",
  "\r\nweird  spacing\n\n\n\nparagraph\n",
];

test("unchanged documents round-trip byte for byte", () => {
  for (const s of samples) {
    const { doc, gen } = parseMarkdown(s);
    assert.equal(serializeDoc(doc, gen), s);
  }
});

test("only the edited block is rewritten", () => {
  const src = "* one\n* two\n\nPara  _em_.\n\n#  Spaced   heading\n";
  const { doc, gen } = parseMarkdown(src);
  // Replace the paragraph (index 1) with an edited copy.
  const para = doc.child(1);
  const edited = nodes.paragraph.create(null, [schema.text("Para "), schema.text("em", [schema.marks.em.create()]), schema.text(". more")]);
  const next = doc.replace(doc.child(0).nodeSize, doc.child(0).nodeSize + para.nodeSize, new Slice(Fragment.from(edited), 0, 0));
  const out = serializeDoc(next, gen);
  assert.equal(out, "* one\n* two\n\nPara _em_. more\n\n#  Spaced   heading\n");
});

test("pasted Markdown keeps the link definitions of both documents", () => {
  const { doc, gen } = parseMarkdown("# Readme\n\nSee [docs][d].\n\nLast\n\n[d]: https://example.com/docs\n");
  const pasted = parsePasted("## Pasted\n\nFrom [there][e].\n\n[e]: https://example.com/there\n").doc;
  // Pasted at the top, then the last paragraph is edited.
  const blocks = [...pasted.content.content, doc.child(0), doc.child(1), nodes.paragraph.create(null, schema.text("Last edited"))];
  const out = serializeDoc(nodes.doc.create(null, blocks), gen);
  assert.ok(out.includes("[d]: https://example.com/docs\n"), out);
  assert.ok(out.includes("[e]: https://example.com/there\n"), out);
});

test("new blocks use the file's style", () => {
  const { gen } = parseMarkdown("* a\n\n__b__\n");
  const md = blocksToMarkdown([nodes.bullet_list.create(null, nodes.list_item.create(null, nodes.paragraph.create(null, schema.text("x", [schema.marks.strong.create()]))))], gen.style);
  assert.equal(md, "* __x__");
});

// Put an X at the start of the nth block's text, or before a word in it.
function edit(source, n, word) {
  const { doc, gen } = parseMarkdown(source);
  const tr = new Transform(doc);
  let at = null;
  doc.forEach((node, offset, i) => {
    if (i === n) node.descendants((child, pos) => {
      if (at === null && child.isText && (!word || child.text.includes(word))) at = offset + 1 + pos + (word ? child.text.indexOf(word) : 0);
    });
  });
  tr.insert(at, schema.text("X", doc.resolve(at).marksAcross(doc.resolve(at + 1))));
  return serializeDoc(tr.doc, gen);
}

// Delete the nth block.
function without(source, n) {
  const { doc, gen } = parseMarkdown(source);
  let from = 0;
  for (let i = 0; i < n; i++) from += doc.child(i).nodeSize;
  return serializeDoc(new Transform(doc).delete(from, from + doc.child(n).nodeSize).doc, gen);
}

test("a block that starts with an indent keeps it on every line", () => {
  assert.equal(edit(" * a\n   more\n\n   para\n\n * b\n", 0), " * Xa\n   more\n\n   para\n\n * b\n");
  assert.equal(edit("  ```\n  one\n    two\n  ```\n", 0), "  ```\n  Xone\n    two\n  ```\n");
});

test("raw HTML keeps the indents it has", () => {
  assert.equal(edit("  <div>\n    x\n  </div>\n", 0), "X  <div>\n    x\n  </div>\n");
});

test("a paragraph that shows nothing stays in the file", () => {
  assert.equal(edit("[]()\n\nsecond\n", 1), "[]()\n\nXsecond\n");
});

test("a divider on the first line doesn\u2019t become front matter", () => {
  const rule = () => nodes.horizontal_rule.create();
  const p = (text) => nodes.paragraph.create(null, schema.text(text));
  const written = (...blocks) => serializeDoc(nodes.doc.create(null, blocks), parseMarkdown("").gen);
  assert.equal(written(rule(), p("a"), rule(), p("b")), "***\n\na\n\n---\n\nb\n");
  assert.equal(written(rule(), rule()), "***\n\n---\n");
  assert.equal(written(rule(), p("a")), "---\n\na\n", "only where it would");
  // A second one added to a file that starts with one.
  const { doc, gen } = parseMarkdown("---\n\na\n");
  const added = new Transform(doc).insert(doc.content.size, rule()).doc;
  assert.equal(serializeDoc(added, gen), "---\n\na\n\n***\n", "the one that was there stays as it is");
});

test("wiki links and alerts are unescaped in text, never in code", () => {
  assert.equal(edit("```\n\\[[^x]]\n```\n", 0), "```\nX\\[[^x]]\n```\n");
  assert.equal(edit("See [[Page]] now\n", 0), "XSee [[Page]] now\n");
  assert.equal(edit("see [[name|**name**]] foo\n", 0), "Xsee [[name|**name**]] foo\n");
  assert.equal(edit("a `\\[[x]]` and ``b` \\[[y]]`` and \\` [[z|*z*]]\n", 0), "Xa `\\[[x]]` and ``b` \\[[y]]`` and \\` [[z|*z*]]\n");
  assert.equal(edit("> [!NOTE]\n> Text\n\nafter\n", 0, "Text"), "> [!NOTE]\n> XText\n\nafter\n");
});

test("an edited list or heading keeps its own style", () => {
  assert.equal(edit("- a\n- b\n\n* c\n* d\n", 1), "- a\n- b\n\n* Xc\n* d\n");
  assert.equal(edit("1. a\n\n1) b\n2) c\n", 1), "1. a\n\n1) Xb\n2) c\n");
  assert.equal(edit("***\n\ntext\n", 1), "***\n\nXtext\n");
  assert.equal(edit("One\n===\n\ntext\n# Two\n", 2), "One\n===\n\ntext\n# XTwo\n");
});

test("an edited task list keeps its checkboxes", () => {
  assert.equal(edit("- [ ] one\n- [x] two\n  - [ ] three\n", 0, "two"), "- [ ] one\n- [x] Xtwo\n  - [ ] three\n");
});

test("lists that come together stay two lists", () => {
  const out = without(" * a\n * b\n\npara\n\n * c\n * d\n", 1);
  const { doc } = parseMarkdown(out);
  assert.deepEqual([doc.childCount, doc.child(0).childCount, doc.child(1).childCount], [2, 2, 2], out);
});

test("link definitions inside a quote or a list survive an edit", () => {
  const out = edit("> See [a][r].\n>\n> [r]: https://example.com\n", 0);
  assert.ok(/^\[r\]: https:\/\/example\.com$/m.test(out), out);
  const src = "> See [a][r].\n>\n> [r]: https://example.com\n\nlast\n";
  assert.equal(edit(src, 1), src.replace("last", "Xlast"));
});

test("an edited list keeps the indent of its nested items", () => {
  assert.equal(edit("* one\n    * child\n* two\n", 0, "two"), "* one\n    * child\n* Xtwo\n");
  assert.equal(edit("- a\n    - b\n        - c\n- d\n", 0, "d"), "- a\n    - b\n        - c\n- Xd\n");
  assert.equal(edit("1. a\n    1. b\n2. c\n", 0, "c"), "1. a\n    1. b\n2. Xc\n");
  assert.equal(edit("- a\n\n    more\n\n- b\n", 0, "b"), "- a\n\n    more\n\n- Xb\n");
  assert.equal(edit("* one\n  * child\n* two\n", 0, "two"), "* one\n  * child\n* Xtwo\n");
});

test("an edited table keeps its own style", () => {
  assert.equal(edit("| a | b |\n|:-----|:------:|\n| 1 | 2 |\n", 0, "1"), "| a | b |\n|:-----|:------:|\n| X1 | 2 |\n");
  assert.equal(edit("|a|b|\n|-|-|\n|1|2|\n", 0, "1"), "|a|b|\n|-|-|\n|X1|2|\n");
  assert.equal(edit("| a  | b |\n| -- | - |\n| 1  | 2 |\n", 0, "1"), "| a  | b |\n| -- | - |\n| X1 | 2 |\n");
  assert.equal(edit("| a | b |\n| - | - |\n| 1 | 2 |\n", 0, "1"), "| a | b |\n| - | - |\n| X1 | 2 |\n");
  assert.equal(edit("| ab | c |\n| -- | - |\n| 1  | 2 |\n", 0, "ab"), "| Xab | c |\n| --- | - |\n| 1   | 2 |\n", "a lined-up table stays lined up");
});

test("cells past the header are hidden, as on GitHub, and kept in the file", () => {
  const src = "| h1 | h2 | h3 |\n| --- | --- | --- |\n| a \\| pipe | `code | pipe` | 3 |\n| x | y | z |\n";
  const { doc } = parseMarkdown(src);
  assert.deepEqual([doc.child(0).child(0).childCount, doc.child(0).child(1).childCount], [3, 3]);
  assert.equal(edit(src, 0, "x"), "| h1 | h2 | h3 |\n| --- | --- | --- |\n| a \\| pipe | \\`code | pipe\\` | 3 |\n| Xx | y | z |\n");
  assert.equal(edit("|a|b|\n|-|-|\n|1|2|3|v|\n", 0, "1"), "|a|b|\n|-|-|\n|X1|2|3|v|\n", "each one, in the table's own spacing");
});

test("hidden cells in a row that becomes the header are shown, so the table stays one", async () => {
  const { EditorState, TextSelection } = await import("prosemirror-state");
  const { tableCommands } = await import("../src/commands.js");
  const { doc, gen } = parseMarkdown("| a | b |\n| - | - |\n| 1 | 2 | 3 |\n| 4 | 5 |\n");
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, 4) });
  tableCommands.deleteRow(state, (tr) => (state = state.apply(tr)));
  const out = serializeDoc(state.doc, gen);
  assert.equal(parseMarkdown(out).doc.child(0).type.name, "table", out);
  assert.ok(out.includes("| 3 |"), out);
});

test("code that starts on an item's first line keeps its text when the list is rewritten", () => {
  const out = edit("- a\n    - b\n- ```\n  abc\n  ```\n- c\n", 0, "a");
  let code = null;
  parseMarkdown(out).doc.descendants((node) => {
    if (node.type.name === "code_block") code = node.textContent;
  });
  assert.equal(code, "abc", out);
});
