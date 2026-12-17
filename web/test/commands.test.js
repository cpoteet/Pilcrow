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
