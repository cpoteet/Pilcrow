import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState, TextSelection } from "prosemirror-state";
import { parseMarkdown, serializeDoc } from "../src/markdown.js";
import { tableCommands } from "../src/commands.js";

// Run a table command with the cursor in the cell that says `cell`, and say what
// is left and which cell the cursor is in.
function inCell(text, cell, command) {
  const { doc, gen } = parseMarkdown(text);
  let at = 0;
  doc.descendants((node, pos) => {
    if (node.isText && node.text === cell) at = pos;
  });
  const view = {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, at) }),
    dispatch: (tr) => (view.state = view.state.apply(tr)),
  };
  command(view.state, view.dispatch, view);
  return [serializeDoc(view.state.doc, gen), view.state.selection.$from.parent.textContent];
}

const table = "| a | b | c |\n| - | - | - |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |\n";
const after = "\nText after it\n";

test("deleting a row leaves the cursor in its column", () => {
  assert.deepEqual(inCell(table, "5", tableCommands.deleteRow), ["| a | b | c |\n| - | - | - |\n| 1 | 2 | 3 |\n| 7 | 8 | 9 |\n", "8"]);
  assert.equal(inCell(table + after, "9", tableCommands.deleteRow)[1], "6", "or in the row above, after the last one");
});

test("deleting a column leaves the cursor in its row", () => {
  assert.deepEqual(inCell(table, "5", tableCommands.deleteColumn), ["| a | c |\n| - | - |\n| 1 | 3 |\n| 4 | 6 |\n| 7 | 9 |\n", "6"]);
  assert.equal(inCell(table + after, "9", tableCommands.deleteColumn)[1], "8", "or in the column before, after the last one");
});

test("deleting the only row of a table does nothing", () => {
  assert.equal(inCell("| a |\n| - |\n", "a", tableCommands.deleteRow)[0], "| a |\n| - |\n");
});

test("Down arrow leaves a block of code that ends the document", async () => {
  const { leaveCodeAtEnd } = await import("../src/commands.js");
  const down = (text, onLastLine = true) => {
    const { doc, gen } = parseMarkdown(text);
    let at = 0;
    doc.descendants((node, pos) => {
      if (node.type.name === "code_block") at = pos + 1;
    });
    const view = { state: EditorState.create({ doc, selection: TextSelection.create(doc, at) }), endOfTextblock: () => onLastLine };
    const done = leaveCodeAtEnd(view.state, (tr) => (view.state = view.state.apply(tr)), view);
    return [done, view.state.selection.$from.parent.type.name, serializeDoc(view.state.doc, gen)];
  };
  assert.deepEqual(down("```\ncode\n```\n").slice(0, 2), [true, "paragraph"]);
  assert.deepEqual(down("- item\n\n  ```\n  code\n  ```\n").slice(0, 2), [true, "paragraph"], "in a list at the end");
  assert.equal(down("```\ncode\n```\n\ntext\n")[0], false, "unless there is a place below");
  assert.equal(down("```\ncode\nmore\n```\n", false)[0], false, "or the cursor isn't on its last line");
  assert.equal(down("```\ncode\n```\n")[2], "```\ncode\n```\n", "an empty paragraph isn't written");
});

test("Backspace at the start of a line after a list or a quote joins it to the last item", async () => {
  const { joinAfterList } = await import("../src/commands.js");
  const { nodes } = await import("../src/schema.js");
  const back = (text) => {
    const parsed = parseMarkdown(text);
    const doc = parsed.doc.type.create(null, [...parsed.doc.content.content, nodes.paragraph.create()]);
    let state = EditorState.create({ doc, selection: TextSelection.create(doc, doc.content.size - 1) });
    const done = joinAfterList(state, (tr) => (state = state.apply(tr)));
    const { $head } = state.selection;
    return [done, serializeDoc(state.doc, parsed.gen), $head.parent.textContent, $head.parentOffset === $head.parent.content.size];
  };
  assert.deepEqual(back("- one\n- two\n"), [true, "- one\n- two\n", "two", true]);
  assert.deepEqual(back("1. one\n   - nested\n"), [true, "1. one\n   - nested\n", "nested", true]);
  assert.deepEqual(back("> quoted\n"), [true, "> quoted\n", "quoted", true]);
  assert.equal(back("Text\n")[0], false, "after a paragraph, Backspace joins as usual");
  const join = (text) => {
    const { doc, gen } = parseMarkdown(text);
    let state = EditorState.create({ doc, selection: TextSelection.create(doc, doc.content.size - doc.lastChild.nodeSize + 1) });
    joinAfterList(state, (tr) => (state = state.apply(tr)));
    const { $head } = state.selection;
    return [serializeDoc(state.doc, gen), $head.parent.textBetween(0, $head.parentOffset)];
  };
  assert.deepEqual(join("- one\n- two\n\nSome *text*\n"), ["- one\n- twoSome *text*\n", "two"]);
  assert.deepEqual(join("> quoted\n\nmore\n"), ["> quotedmore\n", "quoted"]);
});
