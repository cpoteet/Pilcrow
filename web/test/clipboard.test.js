import { test } from "node:test";
import assert from "node:assert/strict";
import { schema } from "../src/schema.js";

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

test("the arrow after an exported footnote isn't read back as part of its note", () => {
  const arrow = nodes.footnote_def.spec.parseDOM.find((r) => r.tag === ".fnb");
  assert.equal(arrow.ignore, true);
  assert.ok(arrow.priority > 50, "comes before the rule for links");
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
