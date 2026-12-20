import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState, TextSelection, AllSelection } from "prosemirror-state";
import { parseMarkdown, serializeDoc } from "../src/markdown.js";
import { clearFormatting } from "../src/commands.js";
import { clearMarkdown, letters } from "../src/clear.js";

// Clear Formatting on the canvas, over a range of the document.
function onCanvas(text, select) {
  const { doc, gen } = parseMarkdown(text);
  const view = {
    state: EditorState.create({ doc, selection: select(doc) }),
    dispatch: (tr) => (view.state = view.state.apply(tr)),
  };
  clearFormatting(view.state, view.dispatch, view);
  return serializeDoc(view.state.doc, gen);
}

const all = (text) => clearMarkdown(text, 0, text.length);

const cases = [
  ["marks", "Some **bold**, __strong__, *em*, _em_, ~~gone~~ and `code`.\n", "Some bold, strong, em, em, gone and code.\n"],
  ["nested marks", "A ***very* loud** [**link**](https://example.com 'T') here\n", "A very loud link here\n"],
  ["headings", "# One #\n\nTwo\n===\n\n### Three *x*\n", "One\n\nTwo\n\nThree x\n"],
  ["lists and quotes keep their markers", "* a **b**\n* [ ] `c`\n\n1) *d*\n\n> # e\n> **f**\n", "* a b\n* [ ] c\n\n1) d\n\n> e\n>\n> f\n"],
  ["reference links", "See [docs][d] and ![pic *x*](a_b.png).\n\n[d]: https://example.com\n", "See docs and ![pic x](a_b.png).\n\n[d]: https://example.com\n"],
  ["escapes, snake_case and addresses", "Keep \\*this\\* and snake_case_name at https://example.com/a_b_c\n", "Keep \\*this\\* and snake_case_name at https://example.com/a_b_c\n"],
  ["text that would become something else", "# 1. First\n\n**- not a list**\n", "1\\. First\n\n\\- not a list\n"],
  ["tables", "| **a** | `b` |\n| --- | --- |\n| [c](d) | e |\n", "| a | b |\n| --- | --- |\n| c | e |\n"],
];

for (const [name, input, want] of cases)
  test(`clear formatting: ${name}`, () => {
    assert.equal(all(input), want);
    assert.equal(onCanvas(input, (doc) => new AllSelection(doc)), want, "the canvas agrees");
  });

test("clear formatting leaves code, HTML and front matter alone", () => {
  for (const s of ["```js\nconst a = `*b*` // **c**\n```\n", "    indented *code*\n", "<div>*x*</div>\n", "---\ntitle: '**x**'\n---\n\nPlain\n"]) assert.equal(all(s), s);
});

test("clear formatting stops at the edges of a selection", () => {
  const next = "**first**\n\nTitle\n=====\n";
  assert.equal(clearMarkdown(next, 0, 11), "first\n\nTitle\n=====\n");
  const entity = "**one &amp; two**\n";
  assert.equal(clearMarkdown(entity, 2, 5), "one **& two**\n");
  const escaped = "**a\\*b c**\n";
  assert.equal(clearMarkdown(escaped, 7, 8), "**a\\*b** c\n");
  const quoted = "> **one\n> two three**\n";
  assert.equal(clearMarkdown(quoted, quoted.indexOf("three"), quoted.indexOf("three") + 5), "> **one\n> two** three\n");
  assert.deepEqual(letters("a\\*b", "a*b"), [0, 1, 1, 2, 3]);
  assert.equal(letters("abc", "xyz"), null);
});

test("clear formatting touches only what is selected", () => {
  const s = "One **two** and **three**.\n\n#  Spaced   heading\n";
  const at = s.indexOf("two");
  assert.equal(clearMarkdown(s, at, at + 3), "One two and **three**.\n\n#  Spaced   heading\n");
  assert.equal(clearMarkdown(s, at, at + 1), "One t**wo** and **three**.\n\n#  Spaced   heading\n");
  // With no selection only the kind of block changes.
  assert.equal(clearMarkdown(s, at, at), s);
  assert.equal(clearMarkdown(s, s.length - 2, s.length - 2), "One **two** and **three**.\n\nSpaced   heading\n");
  const part = (doc) => TextSelection.create(doc, 5, 8);
  assert.equal(onCanvas("One **two** and **three**.\n", part), "One two and **three**.\n");
});
