import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "prosemirror-state";
import { history, undo, redo, closeHistory } from "prosemirror-history";
import { Text } from "@codemirror/state";
import { parseMarkdown, serializeDoc } from "../src/markdown.js";
import { SourceStep, keepText } from "../src/source-step.js";

// A document edited from both sides, as the app does it.
function open(text) {
  const { doc, gen } = parseMarkdown(text);
  keepText(doc, text);
  let state = EditorState.create({ doc, plugins: [history({ newGroupDelay: 600 })] });
  let time = 1000;
  return {
    // Markdown edits. apart: milliseconds since the last change.
    source(text, apart = 1000) {
      const lines = Text.of(text.split("\n"));
      const { doc } = parseMarkdown(text);
      keepText(doc, lines);
      const step = SourceStep.between(state.doc, doc);
      state = state.apply(state.tr.step(step).setTime((time += apart)));
      step.settle();
    },
    canvas(change) {
      state = state.apply(change(closeHistory(state.tr)).setTime((time += 1000)));
    },
    undo: () => undo(state, (tr) => (state = state.apply(tr.setTime((time += 1000))))),
    redo: () => redo(state, (tr) => (state = state.apply(tr.setTime((time += 1000))))),
    text: () => serializeDoc(state.doc, gen),
    doc: () => state.doc,
    steps() {
      const found = [];
      for (const branch of [state.history$.done, state.history$.undone]) branch.items.forEach((item) => void (item.step && found.push(item.step)));
      return found;
    },
  };
}

const versions = ["# One\n\nText\n", "# One\n\n\n\nText\n", "# One\n\n\n\nText\n\n| a | b |\n|:--|--:|\n| 1 | 2 |\n", "Setext\n===\n\n* x\n* y\n\n\n[d]: https://example.com\n"];

test("Markdown edits undo and redo to the exact text", () => {
  const it = open(versions[0]);
  for (const text of versions.slice(1)) it.source(text);
  assert.equal(it.text(), versions[3]);
  for (const text of [2, 1, 0]) {
    assert.ok(it.undo());
    assert.equal(it.text(), versions[text]);
  }
  assert.equal(it.undo(), false);
  for (const text of [1, 2, 3]) {
    assert.ok(it.redo());
    assert.equal(it.text(), versions[text]);
  }
});

test("edits in quick succession are undone at once, and kept as one step", () => {
  const it = open(versions[0]);
  for (let i = 0; i < 20; i++) it.source(`# One${"x".repeat(i)}\n\nText\n`, 100);
  assert.equal(it.steps().length, 1);
  it.undo();
  assert.equal(it.text(), versions[0]);
  it.redo();
  assert.equal(it.text(), `# One${"x".repeat(19)}\n\nText\n`);
});

test("canvas edits before, between and after are undone in place", () => {
  const it = open("First\n\nSecond\n");
  // An empty paragraph at the end isn't in the Markdown, so parsing would lose it.
  it.canvas((tr) => tr.insert(tr.doc.content.size, tr.doc.type.schema.nodes.paragraph.create()).insertText("A", 1));
  const edited = it.doc();
  it.source("AFirst\n\nSecond more\n");
  it.canvas((tr) => tr.insertText("B", 1));
  const last = it.text();
  it.undo();
  assert.equal(it.text(), "AFirst\n\nSecond more\n");
  it.undo();
  assert.ok(it.doc().eq(edited));
  it.undo();
  assert.equal(it.text(), "First\n\nSecond\n");
  for (let i = 0; i < 3; i++) it.redo();
  assert.equal(it.text(), last);
});

test("the history keeps no documents that can be parsed again", () => {
  const it = open(versions[0]);
  for (const text of versions.slice(1)) it.source(text);
  it.undo();
  const kept = () => it.steps().flatMap((step) => [step.from, step.to]).filter((version) => version.doc);
  assert.equal(kept().length, 0);
  it.canvas((tr) => tr.insertText("A", 1));
  it.source(versions[0]);
  assert.equal(kept().length, 1);
});
