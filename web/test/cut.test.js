import { test } from "node:test";
import assert from "node:assert/strict";
import { AllSelection, EditorState, NodeSelection, Selection, TextSelection } from "prosemirror-state";
import { history, undo } from "prosemirror-history";
import { CellSelection, tableEditing } from "prosemirror-tables";
import { parseMarkdown, serializeDoc } from "../src/markdown.js";
import { Fragment, Slice } from "prosemirror-model";
import { cutWhole, moveBlocks, wholeRange } from "../src/cut.js";

// Markdown as the editor writes a whole document again, so expected and actual compare alike.
const canon = (md) => {
  const { doc, gen } = parseMarkdown(md);
  return serializeDoc(doc, gen, false);
};
const write = (state) => serializeDoc(state.doc, parseMarkdown("").gen, false);
const open = (md) => EditorState.create({ doc: parseMarkdown(md).doc, plugins: [history(), cutWhole, tableEditing()] });

// The position at the start, or end, of the first text that holds this.
function at(doc, text, end = false) {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text.includes(text)) found = pos + node.text.indexOf(text) + (end ? text.length : 0);
  });
  assert.ok(found >= 0, `"${text}" is in the document`);
  return found;
}

// The position before the table cell whose text starts with this.
function cell(doc, text) {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && /table_(cell|header)/.test(node.type.name) && node.textContent.startsWith(text)) found = pos;
  });
  return found;
}

const select = (state, selection) => state.apply(state.tr.setSelection(selection));
function between(state, from, to, { fromEnd = false, toStart = false, toNext = false } = {}) {
  let end = at(state.doc, to, !toStart);
  if (toNext) end = Selection.findFrom(state.doc.resolve(state.doc.resolve(end).after()), 1, true).$head.pos;
  return select(state, TextSelection.create(state.doc, at(state.doc, from, fromEnd), end));
}

// Cut as the editor does: the DOM event, the clipboard's copy, then deleting the selection.
function cut(state) {
  cutWhole.props.handleDOMEvents.cut({ state });
  const slice = cutWhole.props.transformCopied(state.selection.content(), { state });
  return { state: state.applyTransaction(state.tr.deleteSelection().setMeta("uiEvent", "cut")).state, slice };
}

// Paste as the editor does: Pilcrow's own handling first, then ProseMirror's.
function paste(state, slice) {
  let out = null;
  const view = { state, dispatch: (tr) => (out = state.apply(tr)) };
  if (state.plugins.some((plugin) => plugin.props.handlePaste?.(view, null, slice))) return out;
  const single = !slice.openStart && !slice.openEnd && slice.content.childCount === 1 ? slice.content.firstChild : null;
  return state.apply(single ? state.tr.replaceSelectionWith(single, false) : state.tr.replaceSelection(slice));
}

const BASE = [
  "Intro.",
  "",
  "# Heading here",
  "",
  "A paragraph.",
  "",
  "```js",
  "const a = 1",
  "const b = 2",
  "```",
  "",
  "<div>",
  "raw html",
  "</div>",
  "",
  "| A | B |",
  "| - | - |",
  "| c1 | d1 |",
  "| c2 | d2 |",
  "",
  "---",
  "",
  "Note[^1].",
  "",
  "[^1]: The note text.",
  "",
  "End.",
  "",
].join("\n");
const CANON = canon(BASE);
const without = (...chunks) =>
  chunks.reduce((md, chunk) => {
    assert.ok(md.includes(chunk), `the Markdown has ${JSON.stringify(chunk)}`);
    return md.replace(chunk, "");
  }, CANON);
const CODE = "```js\nconst a = 1\nconst b = 2\n```\n\n";
const TABLE = "| A  | B  |\n| -- | -- |\n| c1 | d1 |\n| c2 | d2 |\n\n";

// Each: what is selected, and the Markdown left once it is cut.
const blocks = [
  ["a heading", (s) => between(s, "Heading", "here"), without("# Heading here\n\n")],
  ["a paragraph", (s) => between(s, "A paragraph", "A paragraph."), without("A paragraph.\n\n")],
  ["a code block", (s) => between(s, "const a", "= 2"), without(CODE)],
  ["an HTML block", (s) => between(s, "<div>", "</div>"), without("<div>\nraw html\n</div>\n\n")],
  ["a footnote's note", (s) => between(s, "The note", "text."), without("[^1]: The note text.\n\n")],
  ["a heading, a paragraph and a code block", (s) => between(s, "Heading", "= 2"), without("# Heading here\n\nA paragraph.\n\n" + CODE)],
  ["a paragraph, up to the next line's start", (s) => between(s, "A paragraph", "const a", { toStart: true }), without("A paragraph.\n\n")],
  ["a code block, up to the next line's start", (s) => between(s, "const a", "<div>", { toStart: true }), without(CODE)],
  ["a heading, from the end of the line before", (s) => between(s, "Intro.", "here", { fromEnd: true }), without("# Heading here\n\n")],
  ["a whole table", (s) => select(s, CellSelection.create(s.doc, cell(s.doc, "A"), cell(s.doc, "d2"))), without(TABLE)],
  ["a table row", (s) => select(s, CellSelection.create(s.doc, cell(s.doc, "c1"), cell(s.doc, "d1"))), without("| c1 | d1 |\n")],
  ["two table rows", (s) => select(s, CellSelection.create(s.doc, cell(s.doc, "c1"), cell(s.doc, "d2"))), canon(BASE.replace("| c1 | d1 |\n| c2 | d2 |\n", ""))],
  ["a table's header row", (s) => select(s, CellSelection.create(s.doc, cell(s.doc, "A"), cell(s.doc, "B"))), without("| A  | B  |\n| -- | -- |\n").replace("| c1 | d1 |", "| c1 | d1 |\n| -- | -- |")],
  ["a table column", (s) => select(s, CellSelection.create(s.doc, cell(s.doc, "B"), cell(s.doc, "d2"))), CANON.replace(TABLE, "| A  |\n| -- |\n| c1 |\n| c2 |\n\n")],
  ["a divider", (s) => { let hr = -1; s.doc.descendants((n, p) => { if (n.type.name === "horizontal_rule") hr = p; }); return select(s, NodeSelection.create(s.doc, hr)); }, without("---\n\n")],
];
for (const [name, choose, left] of blocks) {
  test(`cutting the whole of ${name} removes it, and pasting puts it back`, () => {
    const before = choose(open(BASE));
    const { state, slice } = cut(before);
    assert.equal(write(state), left);
    assert.ok(state.selection.empty, "nothing is left selected");
    assert.equal(write(paste(state, slice)), canon(BASE));
  });
}

const nested = [
  ["a code block in a list item", "- Item.\n\n  ```\n  code\n  ```\n- Next.\n", "code", "code", "- Item.\n\n- Next.\n"],
  ["a quote in a list item", "- Item.\n\n  > quoted\n- Next.\n", "quoted", "quoted", "- Item.\n\n- Next.\n"],
  ["a code block in a quote", "> Text.\n>\n> ```\n> code\n> ```\n\nEnd.\n", "code", "code", "> Text.\n\nEnd.\n"],
  ["a code block alone in a quote", "Start.\n\n> ```\n> code\n> ```\n\nEnd.\n", "code", "code", "Start.\n\nEnd.\n"],
  ["a heading in a quote", "> # Title\n>\n> Text.\n", "Title", "Title", "> Text.\n"],
  ["an HTML block and a table", BASE, "<div>", "d2", without("<div>\nraw html\n</div>\n\n" + TABLE)],
];
for (const [name, md, from, to, left] of nested)
  test(`cutting the whole of ${name} removes it, and pasting puts it back`, () => {
    const { state, slice } = cut(between(open(md), from, to));
    assert.equal(write(state), canon(left));
    assert.equal(write(paste(state, slice)), canon(md));
  });

test("cutting from the end of the line before a table to the start of the line after a divider takes both", () => {
  const s = open(BASE);
  const { state, slice } = cut(select(s, TextSelection.create(s.doc, at(s.doc, "</div>", true), at(s.doc, "Note"))));
  assert.equal(write(state), CANON.replace(TABLE + "---\n\n", ""));
  assert.equal(write(paste(state, slice)), CANON);
});

test("cutting a picture alone on its line takes the line", () => {
  const md = "Before.\n\n![A picture](pic.png)\n\nAfter.\n";
  let s = open(md);
  let pic = -1;
  s.doc.descendants((node, pos) => {
    if (node.type.name === "image") pic = pos;
  });
  const { state, slice } = cut(select(s, NodeSelection.create(s.doc, pic)));
  assert.equal(write(state), canon("Before.\n\nAfter.\n"));
  assert.equal(write(paste(state, slice)), canon(md));
  const inline = open("Text ![A picture](pic.png) more.\n");
  inline.doc.descendants((node, pos) => {
    if (node.type.name === "image") pic = pos;
  });
  assert.equal(write(cut(select(inline, NodeSelection.create(inline.doc, pic))).state), canon("Text  more.\n"));
});

test("a cut leaves the cursor in text, never in code, so pasting there isn't taken as plain text", () => {
  const md = "```\ncode\n```\n\n![A picture](pic.png)\n\n```\nmore\n```\n";
  const s = open(md);
  let pic = -1;
  s.doc.descendants((node, pos) => {
    if (node.type.name === "image") pic = pos;
  });
  const { state, slice } = cut(select(s, NodeSelection.create(s.doc, pic)));
  assert.ok(!state.selection.$head.parent.type.spec.code, "the cursor isn't in code");
  assert.equal(write(state), canon("```\ncode\n```\n\n```\nmore\n```\n"));
  assert.equal(write(paste(state, slice)), canon(md));
  const after = cut(between(open("```\none\n```\n\nText.\n\nMore.\n"), "Text.", "Text."));
  assert.equal(after.state.selection.$head.parent.textContent, "More.");
});

test("front matter cut whole goes, and comes back", () => {
  const md = "---\ntitle: x\n---\n\nBody.\n";
  const { state, slice } = cut(between(open(md), "title", "x"));
  assert.equal(write(state), "Body.\n");
  assert.equal(write(paste(state, slice)), canon(md));
});

// Cuts that take part of something, or something that can't go, leave it to ProseMirror.
const parts = [
  ["the text of one table cell", (s) => between(s, "c1", "c1"), canon(BASE.replace("| c1 |", "|  |"))],
  ["some table cells", (s) => select(s, CellSelection.create(s.doc, cell(s.doc, "A"), cell(s.doc, "c1"))), canon(BASE.replace("| A |", "|  |").replace("| c1 |", "|  |"))],
  ["part of a code block", (s) => between(s, "const b", "= 2"), CANON.replace("const b = 2", "")],
  ["part of a heading", (s) => between(s, "here", "here"), CANON.replace("Heading here", "Heading")],
  ["the whole of the only paragraph", (s) => select(s, TextSelection.create(s.doc, 1, s.doc.content.size - 1)), null],
];
for (const [name, choose, left] of parts) {
  test(`cutting ${name} takes only that, and pasting puts it back`, () => {
    const base = name.includes("only paragraph") ? "Only.\n" : BASE;
    const { state, slice } = cut(choose(open(base)));
    if (left) assert.equal(write(state), left);
    assert.equal(write(paste(state, slice)), canon(base));
  });
}

test("cutting everything and pasting it back changes nothing", () => {
  const base = open(BASE);
  const { state, slice } = cut(select(base, new AllSelection(base.doc)));
  assert.equal(write(state), "");
  assert.equal(write(paste(state, slice)), canon(BASE));
});

// Lists and quotes: what is selected, and the Markdown left once it is cut.
const lists = [
  ["a bulleted list", "Intro.\n\n- a\n- b\n- c\n\nAfter.\n", "a", "c", "Intro.\n\nAfter.\n"],
  ["a numbered list", "Intro.\n\n1. a\n2. b\n3. c\n\nAfter.\n", "a", "c", "Intro.\n\nAfter.\n"],
  ["a numbered list from 3", "Intro.\n\n3. a\n4. b\n\nAfter.\n", "a", "b", "Intro.\n\nAfter.\n"],
  ["a task list", "Intro.\n\n- [ ] a\n- [x] b\n\nAfter.\n", "a", "b", "Intro.\n\nAfter.\n"],
  ["a list before another list", "Intro.\n\n- a\n- b\n\n1. one\n2. two\n", "a", "b", "Intro.\n\n1. one\n2. two\n"],
  ["a list at the start", "- a\n- b\n\nAfter.\n", "a", "b", "After.\n"],
  ["a list at the end", "Intro.\n\n1. a\n2. b\n", "a", "b", "Intro.\n"],
  ["a list that is the whole document", "1. a\n2. b\n", "a", "b", ""],
  ["a one-item list, by its line", "Intro.\n\n1. only\n\nEnd.\n", "only", "only", "Intro.\n\nEnd.\n"],
  ["a nested list", "- a\n  1. b\n  2. c\n- d\n", "b", "c", "- a\n- d\n"],
  ["a list inside a quote", "> Intro.\n>\n> 1. a\n> 2. b\n\nAfter.\n", "a", "b", "> Intro.\n\nAfter.\n"],
  ["a quote", "Intro.\n\n> one\n>\n> two\n\nAfter.\n", "one", "two", "Intro.\n\nAfter.\n"],
  ["a one-line quote, by its line", "Intro.\n\n> only line\n\nEnd.\n", "only", "line", "Intro.\n\nEnd.\n"],
  ["a quote holding only a list", "Intro.\n\n> - a\n> - b\n\nAfter.\n", "a", "b", "Intro.\n\nAfter.\n"],
  ["a quote that is the whole document", "> one\n>\n> two\n", "one", "two", ""],
  ["one paragraph of a quote", "> one\n>\n> two\n", "two", "two", "> one\n"],
  ["a middle item", "- a\n- b\n- c\n", "b", "b", "- a\n- c\n"],
  ["a first item", "- a\n- b\n- c\n", "a", "a", "- b\n- c\n"],
  ["a last item", "- a\n- b\n- c\n", "c", "c", "- a\n- b\n"],
  ["two middle items", "- a\n- b\n- c\n- d\n", "b", "c", "- a\n- d\n"],
  ["a numbered item", "1. a\n2. b\n3. c\n", "b", "b", "1. a\n2. c\n"],
  ["a task", "- [ ] a\n- [x] b\n- [ ] c\n", "b", "b", "- [ ] a\n- [ ] c\n"],
  ["an item and its nested list", "- a\n  - x\n- b\n", "a", "x", "- b\n"],
  ["whole paragraphs", "One.\n\nTwo.\n\nThree.\n", "One", "Two.", "Three.\n"],
];
for (const [name, md, from, to, left] of lists) {
  test(`cutting the whole of ${name} removes it, and pasting puts it back`, () => {
    const { state, slice } = cut(between(open(md), from, to));
    assert.equal(write(state), canon(left));
    assert.equal(write(paste(state, slice)), canon(md));
  });
  test(`cutting the whole of ${name}, up to the next line, removes it`, () => {
    const { state, slice } = cut(between(open(md + "\nTail.\n"), from, to, { toNext: true }));
    assert.equal(write(state), canon(left + "\nTail.\n"));
    assert.equal(write(paste(state, slice)), canon(md + "\nTail.\n"));
  });
}

// Cuts that leave part of a list or quote, pasted back where they were.
const partial = [
  ["the last items, from part-way through one", "- a\n- the b\n- c\n\nAfter.\n", "b", "c"],
  ["a nested list and the item after", "- a\n  - b\n  - c\n- d\n", "b", "d"],
  ["part of a line", "Some words here.\n\nNext.\n", "words", "here"],
  ["the start of a line in a quote", "> some words here\n", "some", "some"],
  ["the start of a line in a list", "- some words\n- more\n", "some", "some"],
  ["the start of a line in a list in a quote", "> - quoted words\n", "quoted", "quoted"],
  ["the start of a line in a nested list", "- a\n  - some words\n- b\n", "some", "some"],
  ["from the start of one item into the next", "- one\n- two\n- three\n", "one", "tw"],
  ["from the start of a quote into its next line", "> first line\n>\n> second line\n", "first", "sec"],
  ["part of a one-line quote", "Intro.\n\n> only line\n\nEnd.\n", "only", "only"],
  ["the middle of a line in a quote", "> some words here\n", "words", "words"],
];
for (const [name, md, from, to] of partial)
  test(`cutting and pasting back changes nothing: ${name}`, () => {
    const { state, slice } = cut(between(open(md), from, to));
    assert.equal(write(paste(state, slice)), canon(md));
  });

test("undoing a whole cut gives back what it took", () => {
  for (const choose of [(s) => between(s, "const a", "= 2"), (s) => select(s, CellSelection.create(s.doc, cell(s.doc, "B"), cell(s.doc, "d2")))]) {
    const before = choose(open(BASE));
    let { state } = cut(before);
    undo(state, (tr) => (state = state.apply(tr)));
    assert.ok(state.doc.eq(before.doc));
  }
});

test("copying a whole block, list or table copies it as itself; copying prose copies its text", () => {
  const copy = (state) => cutWhole.props.transformCopied(state.selection.content(), { state });
  const code = copy(between(open(BASE), "const a", "= 2"));
  assert.equal(code.openStart + code.openEnd, 0);
  assert.equal(code.content.firstChild.type.name, "code_block");
  const list = copy(between(open("1. a\n2. b\n"), "a", "b"));
  assert.equal(list.openStart + list.openEnd, 0);
  assert.equal(list.content.firstChild.type.name, "ordered_list");
  const para = copy(between(open(BASE), "A paragraph", "A paragraph."));
  assert.ok(para.openStart > 0, "a paragraph's text pastes into a line");
  const part = copy(between(open("1. a\n2. b\n3. c\n"), "a", "b"));
  assert.equal(part.content.firstChild.type.name, "ordered_list");
  assert.equal(part.openStart, 1, "whole items are copied in their list");
});

// Cut one thing, put the cursor somewhere else, paste.
function moveTo(state, text, end) {
  return select(state, TextSelection.create(state.doc, at(state.doc, text, end)));
}
const elsewhere = [
  ["a code block into the middle of a line", BASE, (s) => between(s, "const a", "= 2"), (s) => moveTo(s, "tro."), without(CODE).replace("Intro.", "In\n\n" + CODE.trim() + "\n\ntro.")],
  ["a code block after the last line", BASE, (s) => between(s, "const a", "= 2"), (s) => moveTo(s, "End.", true), without(CODE) + "\n" + CODE.trim() + "\n"],
  ["a heading before a line", BASE, (s) => between(s, "Heading", "here"), (s) => moveTo(s, "End."), without("# Heading here\n\n").replace("End.", "# Heading here\n\nEnd.")],
  ["a list item after another list's item", "- a\n- b\n- c\n\n1. one\n2. two\n", (s) => between(s, "b", "b"), (s) => moveTo(s, "one", true), canon("- a\n- c\n\n1. one\n2. b\n3. two\n")],
  ["a list item before another list's item", "- a\n- b\n- c\n\n1. one\n2. two\n", (s) => between(s, "b", "b"), (s) => moveTo(s, "two"), canon("- a\n- c\n\n1. one\n2. b\n3. two\n")],
  ["a whole list into the middle of an item", "- a\n- b\n\n1. one\n2. two\n", (s) => between(s, "a", "b"), (s) => moveTo(s, "ne"), canon("1. o\n2. a\n3. b\n4. ne\n5. two\n")],
  ["a whole list at the end of an item, nested", "- a\n- b\n\n1. one\n2. two\n", (s) => between(s, "a", "b"), (s) => moveTo(s, "one", true), canon("1. one\n   - a\n   - b\n2. two\n")],
  ["a list item into a paragraph", "- a\n- b\n\nText.\n", (s) => between(s, "b", "b"), (s) => moveTo(s, "Text.", true), canon("- a\n\nText.\n\n- b\n")],
  ["a code block into a table cell", BASE, (s) => between(s, "const a", "= 2"), (s) => moveTo(s, "c2", true), canon(without(CODE).replace("| c2 |", "| c2const a = 1 const b = 2 |"))],
  ["a table row after the last line", BASE, (s) => select(s, CellSelection.create(s.doc, cell(s.doc, "c1"), cell(s.doc, "d1"))), (s) => moveTo(s, "End.", true), null],
];
for (const [name, md, choose, move, want] of elsewhere)
  test(`pasting ${name}`, () => {
    const { state, slice } = cut(choose(open(md)));
    const out = write(paste(move(state), slice));
    if (want) assert.equal(out, want);
    else assert.match(out, /End\.\n\n\| c1 +\| d1 +\|\n/);
  });

// Rows and columns cut and pasted into another row or column of a table go in there, moving nothing else.
const TABLE3 = "| H1 | H2 | H3 |\n| -- | -- | -- |\n| a1 | a2 | a3 |\n| b1 | b2 | b3 |\n| c1 | c2 | c3 |\n";
const lines = [
  ["a row, after the cursor's row", (s) => select(s, CellSelection.create(s.doc, cell(s.doc, "a1"), cell(s.doc, "a3"))), "c3", true, "| H1 | H2 | H3 |\n| -- | -- | -- |\n| b1 | b2 | b3 |\n| c1 | c2 | c3 |\n| a1 | a2 | a3 |\n"],
  ["a row, before the cursor's row from a cell's start", (s) => select(s, CellSelection.create(s.doc, cell(s.doc, "c1"), cell(s.doc, "c3"))), "a1", false, "| H1 | H2 | H3 |\n| -- | -- | -- |\n| c1 | c2 | c3 |\n| a1 | a2 | a3 |\n| b1 | b2 | b3 |\n"],
  ["a column, after the cursor's column", (s) => select(s, CellSelection.create(s.doc, cell(s.doc, "H1"), cell(s.doc, "c1"))), "b3", true, "| H2 | H3 | H1 |\n| -- | -- | -- |\n| a2 | a3 | a1 |\n| b2 | b3 | b1 |\n| c2 | c3 | c1 |\n"],
  ["a column, before the cursor's column from a cell's start", (s) => select(s, CellSelection.create(s.doc, cell(s.doc, "H3"), cell(s.doc, "c3"))), "a1", false, "| H3 | H1 | H2 |\n| -- | -- | -- |\n| a3 | a1 | a2 |\n| b3 | b1 | b2 |\n| c3 | c1 | c2 |\n"],
];
for (const [name, choose, target, end, want] of lines)
  test(`moving ${name}`, () => {
    const { state, slice } = cut(choose(open(TABLE3)));
    const out = paste(select(state, TextSelection.create(state.doc, at(state.doc, target, end))), slice);
    assert.equal(write(out), canon(want));
    if (name.includes("column")) assert.equal(out.selection.$head.parent.textContent, name.includes("after") ? "H1" : "H3");
  });

test("a drop of whole blocks moves them; a drop onto themselves does nothing", () => {
  let s = between(open(BASE), "const a", "= 2");
  const view = (state, pos) => ({ state, posAtCoords: () => ({ pos }), dispatch: (tr) => (s = state.apply(tr)) });
  assert.equal(cutWhole.props.handleDrop(view(s, s.doc.content.size), {}, null, true), true);
  assert.equal(write(s), without(CODE) + "\n" + CODE.trim() + "\n");
  const before = s;
  assert.equal(cutWhole.props.handleDrop(view(between(s, "const a", "= 2"), at(s.doc, "const b")), {}, null, true), true);
  assert.equal(write(s), write(before));
  assert.equal(cutWhole.props.handleDrop(view(between(s, "Intro", "Intro"), 0), {}, null, false), false, "a copying drop is ProseMirror's");
});

test("whole rows copied, not cut, and pasted into a table go in as rows; other cells overwrite", () => {
  const base = open(TABLE3);
  const s = select(base, CellSelection.create(base.doc, cell(base.doc, "a1"), cell(base.doc, "a3")));
  const slice = cutWhole.props.transformCopied(s.selection.content(), { state: s });
  const into = select(s, TextSelection.create(s.doc, at(s.doc, "c3", true)));
  assert.equal(write(paste(into, slice)), canon(TABLE3 + "| a1 | a2 | a3 |\n"));
  const some = select(s, CellSelection.create(s.doc, cell(s.doc, "a1"), cell(s.doc, "a2")));
  const cells = cutWhole.props.transformCopied(some.selection.content(), { state: some });
  const over = select(some, TextSelection.create(some.doc, at(some.doc, "c1")));
  assert.equal(write(paste(over, cells)), canon(TABLE3.replace("| c1 | c2 |", "| a1 | a2 |")));
});

test("the first line of an item that holds a nested list is cut as text, not as the item's first block", () => {
  const md = "- a\n  - x\n- b\n";
  const { state, slice } = cut(between(open(md), "a", "a"));
  assert.ok(!write(state).includes("- - x"));
  assert.equal(write(paste(state, slice)), canon(md));
});

// Dragging whole blocks: what is selected, where it is dropped, and the Markdown after.
const drags = [
  ["a code block below the last line", BASE, (s) => between(s, "const a", "= 2"), (d) => d.content.size, without(CODE) + "\n" + CODE.trim() + "\n"],
  ["a list above the first line", "Intro.\n\n- a\n- b\n\nEnd.\n", (s) => between(s, "a", "b"), () => 0, canon("- a\n- b\n\nIntro.\n\nEnd.\n")],
  ["a paragraph below the next one", "One.\n\nTwo.\n\nThree.\n", (s) => between(s, "One.", "One."), (d) => at(d, "Two.", true) + 1, canon("Two.\n\nOne.\n\nThree.\n")],
];
for (const [name, md, choose, where, want] of drags)
  test(`dragging ${name} moves it`, () => {
    const s = choose(open(md));
    const tr = moveBlocks(s, wholeRange(s.selection), where(s.doc));
    assert.equal(write(s.apply(tr)), want);
  });

test("dropping whole blocks onto themselves does nothing", () => {
  const s = between(open(BASE), "const a", "= 2");
  assert.ok(moveBlocks(s, wholeRange(s.selection), at(s.doc, "const b")) === null);
});

const copy = (state) => cutWhole.props.transformCopied(state.selection.content(), { state });
const caret = (state, text, end = false) => select(state, TextSelection.create(state.doc, at(state.doc, text, end)));

test("a cut paragraph pasted into a table cell goes into the cell, keeping its marks", () => {
  const s = open("**A** b\n\nNext.\n\n| foo | b |\n| - | - |\n| x | y |\n");
  const { state, slice } = cut(between(s, "A", "b"));
  const out = paste(select(state, TextSelection.create(state.doc, at(state.doc, "foo") + 1)), slice);
  assert.equal(write(out), canon("Next.\n\n| f**A** boo | b |\n| - | - |\n| x | y |\n"));
});

test("a list pasted into a table cell inside a list item goes into the cell as text", () => {
  const s = open("- item\n\n  | foo | b |\n  | - | - |\n  | x | y |\n\n1. one\n2. two\n");
  const slice = copy(between(s, "one", "two"));
  const out = paste(select(s, TextSelection.create(s.doc, at(s.doc, "foo") + 1)), slice);
  assert.equal(write(out), canon("- item\n\n  | fone twooo | b |\n  | - | - |\n  | x | y |\n\n1. one\n2. two\n"));
});

test("columns pasted into a taller table leave its rows lined up", () => {
  const s = open("| A | B | C |\n| - | - | - |\n| a | b | c |\n\n| P | Q |\n| - | - |\n| p1 | q1 |\n| p2 | q2 |\n");
  const slice = copy(select(s, CellSelection.create(s.doc, cell(s.doc, "A"), cell(s.doc, "b"))));
  const out = paste(caret(s, "Q"), slice);
  assert.equal(write(out), canon("| A | B | C |\n| - | - | - |\n| a | b | c |\n\n| P | A | B | Q |\n| - | - | - | - |\n| p1 | a | b | q1 |\n| p2 |  |  | q2 |\n"));
});

test("a paste is only taken for the cut when it is the same: not a plain paste, not another picture", () => {
  const { state } = cut(between(open("Intro.\n\n# Head\n\nEnd.\n"), "Head", "Head"));
  const plain = new Slice(Fragment.from(state.schema.nodes.paragraph.create(null, state.schema.text("Head"))), 1, 1);
  assert.equal(write(paste(state, plain)), canon("Intro.Head\n\nEnd.\n"));
  const pics = open("Before.\n\n![One](one.png)\n\n![Two](two.png)\n");
  let one = -1;
  let two = -1;
  pics.doc.descendants((node, pos) => {
    if (node.type.name === "image") (node.attrs.src === "one.png" ? (one = pos) : (two = pos));
  });
  const other = copy(select(pics, NodeSelection.create(pics.doc, two)));
  const after = cut(select(pics, NodeSelection.create(pics.doc, one))).state;
  assert.equal(write(paste(after, other)), canon("Before.![Two](two.png)\n\n![Two](two.png)\n"));
});

test("whole lists pasted over a whole item take its place", () => {
  const s = open("1. one\n2. two\n\nText.\n\n- alpha\n- beta\n- gamma\n");
  const slice = copy(between(s, "one", "two"));
  assert.equal(write(paste(between(s, "beta", "beta"), slice)), canon("1. one\n2. two\n\nText.\n\n- alpha\n- one\n- two\n- gamma\n"));
});

test("cutting an item beside one that holds only code leaves the cursor in a line of text", () => {
  const { state, slice } = cut(between(open("- normal\n-     code\n"), "normal", "normal"));
  assert.equal(state.selection.$head.parent.type.name, "paragraph");
  assert.equal(write(paste(state, slice)), canon("- normal\n-     code\n"));
});

test("a picture dragged from outside the selection is left to ProseMirror, and its drag data is the picture", () => {
  const s = between(open("Whole paragraph.\n\n![Pic](pic.png)\n"), "Whole", "paragraph.");
  let pic = -1;
  s.doc.descendants((node, pos) => {
    if (node.type.name === "image") pic = pos;
  });
  const picture = NodeSelection.create(s.doc, pic).content();
  assert.ok(cutWhole.props.transformCopied(picture, { state: s }) === picture);
  const view = { state: s, dragging: { node: NodeSelection.create(s.doc, pic) }, posAtCoords: () => ({ pos: 0 }), dispatch: () => assert.fail("moved the selection") };
  assert.equal(cutWhole.props.handleDrop(view, {}, picture, true), false);
});
