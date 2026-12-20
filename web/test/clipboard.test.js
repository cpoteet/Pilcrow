import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState, TextSelection } from "prosemirror-state";
import { parseMarkdown, serializeDoc } from "../src/markdown.js";
import { schema } from "../src/schema.js";
import { cutLeavesLine } from "../src/cut.js";

const { nodes } = schema;

// Enough of an element for a parse rule: its attributes, classes and whether its items hold paragraphs.
const element = ({ attrs = {}, classes = [], paragraphs = false } = {}) => ({
  getAttribute: (name) => attrs[name] ?? null,
  hasAttribute: (name) => name in attrs,
  classList: { contains: (name) => classes.includes(name) },
  querySelector: (selector) => (selector === ":scope>li>p" && paragraphs ? {} : null),
});
const rule = (type) => nodes[type].spec.parseDOM[0];
const domAttrs = (node) => node.type.spec.toDOM(node)[1];

test("a tight list copied from Pilcrow stays tight, though its items hold paragraphs", () => {
  for (const type of ["bullet_list", "ordered_list"]) {
    const copied = element({ classes: domAttrs(nodes[type].create({ tight: true }, nodes.list_item.createAndFill())).class.split(" "), paragraphs: true });
    assert.equal(rule(type).getAttrs(copied).tight, true, type);
    assert.equal(rule(type).getAttrs(element({ paragraphs: true })).tight, false, `${type}: loose elsewhere`);
    assert.equal(rule(type).getAttrs(element()).tight, true, `${type}: items without paragraphs`);
  }
});

test("a line break keeps how it was written", () => {
  for (const slash of [true, false]) {
    const attrs = domAttrs(nodes.hard_break.create({ slash }));
    assert.equal(rule("hard_break").getAttrs(element({ attrs })).slash, slash);
  }
});

test("a footnote's number isn't read back as part of its note", () => {
  const spec = nodes.footnote_def.spec.toDOM(nodes.footnote_def.createAndFill({ label: "1" }));
  const [, , label, body] = spec;
  assert.equal(label[0], "span", "the number comes first");
  assert.deepEqual(body, ["div", 0], "the note's content is in the div after it");
  assert.equal(rule("footnote_def").contentElement, ":scope>div");
});

test("a table row keeps the cells past the header's", () => {
  const row = nodes.table_row.create({ extra: ["3", " four "] }, nodes.table_cell.createAndFill());
  assert.deepEqual(rule("table_row").getAttrs(element({ attrs: domAttrs(row) })).extra, ["3", " four "]);
  assert.deepEqual(domAttrs(nodes.table_row.create(null, nodes.table_cell.createAndFill())), {});
  for (const bad of ['["ok", 2]', "[]", "{}", "not json"])
    assert.equal(rule("table_row").getAttrs(element({ attrs: { "data-extra": bad } })).extra, null, bad);
});

test("front matter is read back as front matter, of its kind", () => {
  for (const kind of ["yaml", "toml"]) {
    const attrs = domAttrs(nodes.frontmatter.create({ kind }));
    assert.equal(rule("frontmatter").getAttrs(element({ attrs })).kind, kind);
  }
  assert.equal(rule("frontmatter").tag, "pre.front");
});

// Cut from the start of one text to the end of another, paste it back, and give the Markdown.
function cutAndPasteBack(md, fromText, toText) {
  const { doc, gen } = parseMarkdown(md);
  const find = (text, end) => {
    let found = -1;
    doc.descendants((node, pos) => {
      if (found < 0 && node.isText && node.text.includes(text)) found = pos + node.text.indexOf(text) + (end ? text.length : 0);
    });
    return found;
  };
  let state = EditorState.create({ doc, plugins: [cutLeavesLine] });
  state = state.apply(state.tr.setSelection(TextSelection.create(doc, find(fromText, false), find(toText, true))));
  const slice = state.selection.content();
  state = state.applyTransaction(state.tr.deleteSelection().setMeta("uiEvent", "cut")).state;
  state = state.apply(state.tr.replaceSelection(slice));
  return serializeDoc(state.doc, gen, false);
}

const cuts = [
  ["a whole list before a paragraph", "Intro.\n\n- a\n- b\n- c\n\nAfter.\n", "a", "c"],
  ["a whole list before another list", "Intro.\n\n- a\n- b\n\n1. one\n2. two\n", "a", "b"],
  ["a whole list at the end", "Intro.\n\n- a\n- b\n", "a", "b"],
  ["a whole quote", "Intro.\n\n> one\n>\n> two\n\nAfter.\n", "one", "two"],
  ["whole paragraphs", "One.\n\nTwo.\n\nThree.\n", "One", "Two."],
  ["the last items, from part-way through one", "- a\n- the b\n- c\n\nAfter.\n", "b", "c"],
  ["the middle items", "- a\n- b\n- c\n- d\n", "b", "c"],
  ["the first items", "- a\n- b\n- c\n", "a", "b"],
  ["all the items of a nested list", "- a\n  - b\n  - c\n- d\n", "b", "c"],
  ["a nested list and the item after", "- a\n  - b\n  - c\n- d\n", "b", "d"],
  ["a list inside a quote", "> Intro.\n>\n> - a\n> - b\n\nAfter.\n", "a", "b"],
  ["a whole numbered list from 3", "Intro.\n\n3. a\n4. b\n\nAfter.\n", "a", "b"],
  ["part of a line", "Some words here.\n\nNext.\n", "words", "here"],
];
for (const [name, md, from, to] of cuts)
  test(`cutting and pasting back changes nothing: ${name}`, () => assert.equal(cutAndPasteBack(md, from, to), md));
