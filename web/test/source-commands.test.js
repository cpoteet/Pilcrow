import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { insertBlockText, insertDivider, markdownTable } from "../src/source-commands.js";

// A block put into the Markdown where | is, and where the cursor is then.
function insert(marked, command) {
  const at = marked.indexOf("|");
  const view = {
    state: EditorState.create({ doc: marked.replace("|", ""), selection: { anchor: at } }),
    dispatch: (spec) => (view.state = view.state.update(spec).state),
  };
  command(view);
  const text = view.state.doc.toString();
  const { head } = view.state.selection.main;
  return text.slice(0, head) + "|" + text.slice(head);
}

const cases = [
  ["on the first line, where --- could open front matter", "|\nText\n", "***\n|\nText\n"],
  ["after the line the cursor is in", "one|\n", "one\n\n---\n|"],
  ["apart from a line of text above, which --- would make a heading", "one\n|", "one\n\n---\n|"],
  ["on an empty line with room above it", "one\n\n|", "one\n\n---\n|"],
  ["apart from the text below", "one|\ntwo\n", "one\n\n---\n|\ntwo\n"],
  ["between two paragraphs", "one|\n\ntwo\n", "one\n\n---\n|\ntwo\n"],
];

for (const [name, text, want] of cases) test(`a divider in the Markdown view: ${name}`, () => assert.equal(insert(text, insertDivider), want));

test("a block on an indented empty line stays in its list", () => {
  assert.equal(insert("- one\n\n  |\n\n- two\n", insertBlockText("```\n\n```", 4)), "- one\n\n  ```\n  |\n  ```\n\n- two\n");
  assert.equal(insert("- one\n\n  |\n\n- two\n", insertDivider), "- one\n\n  ---\n|\n- two\n");
});

test("a code block in the Markdown view has the cursor in it", () => {
  assert.equal(insert("one|\n", insertBlockText("```\n\n```", 4)), "one\n\n```\n|\n```\n");
});

test("a table in the Markdown view has the cursor in its first cell", () => {
  assert.equal(insert("one\n|", insertBlockText(markdownTable(2, 1), 2)), "one\n\n| |    |\n| --- |\n|     |\n");
});
