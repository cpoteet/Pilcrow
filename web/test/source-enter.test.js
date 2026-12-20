import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";

// CodeMirror looks at the page as it loads; this much of one will do.
globalThis.addEventListener ??= () => {};
globalThis.document ??= { documentElement: { style: {} }, addEventListener() {} };
const { enterInMarkdown, inCode, activeFormats, inListItems } = await import("../src/source-view.js");

const stateAt = (marked) => {
  const state = EditorState.create({ doc: marked.replace("|", ""), selection: { anchor: marked.indexOf("|") }, extensions: markdown({ base: markdownLanguage }) });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state;
};

// Press Return where | is, as often as asked, and show where the cursor ends up.
function enter(marked, times = 1) {
  const view = { state: stateAt(marked), dispatch: (tr) => (view.state = (tr.state ? tr : view.state.update(tr)).state) };
  for (let i = 0; i < times; i++) {
    ensureSyntaxTree(view.state, view.state.doc.length, 5000);
    if (!enterInMarkdown(view)) view.dispatch({ changes: { from: view.state.selection.main.head, insert: "\n" }, selection: { anchor: view.state.selection.main.head + 1 } });
  }
  const text = view.state.doc.toString();
  const { head } = view.state.selection.main;
  return text.slice(0, head) + "|" + text.slice(head);
}

const cases = [
  ["Return continues a list", "- one|", 1, "- one\n- |"],
  ["Return twice leaves it, with a blank line after", "- one|", 2, "- one\n\n|"],
  ["the same for numbers", "1. one|", 2, "1. one\n\n|"],
  ["and tasks", "- [ ] one|", 2, "- [ ] one\n\n|"],
  ["an empty nested item moves out a level", "- one\n  - two|", 2, "- one\n  - two\n- |"],
  ["and then out of the list", "- one\n  - two|", 3, "- one\n  - two\n\n|"],
  ["a list set in by a space or two", "  - one|", 2, "  - one\n\n|"],
  ["a task with room in its marker", "-  [ ] one|", 2, "-  [ ] one\n\n|"],
  ["a list in a quotation stays quoted", "> - one|", 2, "> - one\n>\n> |"],
  ["leaving in the middle keeps the items after apart", "1. one|\n2. two\n", 2, "1. one\n\n|\n\n2. two\n"],
];
for (const [name, text, times, want] of cases) test(`in the Markdown view, ${name}`, () => assert.equal(enter(text, times), want));

test("the Markdown view knows when the cursor is in code", () => {
  assert.equal(inCode(stateAt("```\nlet x|\n```\n")), true);
  assert.equal(inCode(stateAt("    indented|\n")), true);
  assert.equal(inCode(stateAt("Text|\n")), false);
  assert.equal(inCode(stateAt("Some `code|` here\n")), false);
  assert.equal(inCode(stateAt("Text\n\n    |abc\n")), true);
  // Where a divider would go: after the line.
  const fence = stateAt("```\ncode\n```|\n");
  assert.equal(inCode(fence, fence.doc.line(3).to), false);
  const open = stateAt("~~~js\ncode|");
  assert.equal(inCode(open, open.doc.length), true);
  const inside = stateAt("```\nco|de\n```\n");
  assert.equal(inCode(inside, inside.doc.line(2).to), true);
});

test("in the Markdown view, Undo takes back the Return that left a list, all at once", async () => {
  const { history, undo } = await import("@codemirror/commands");
  const state = EditorState.create({ doc: "- one", selection: { anchor: 5 }, extensions: [markdown({ base: markdownLanguage }), history()] });
  const view = { state, dispatch: (tr) => (view.state = (tr.state ? tr : view.state.update(tr)).state) };
  for (let i = 0; i < 2; i++) {
    ensureSyntaxTree(view.state, view.state.doc.length, 5000);
    enterInMarkdown(view);
  }
  assert.equal(view.state.doc.toString(), "- one\n\n");
  undo(view);
  assert.equal(view.state.doc.toString(), "- one\n- ");
});

const formats = (marked) => [...activeFormats(stateAt(marked))].sort().join(" ");
const formatCases = [
  ["a heading, from its start", "|## Title\n", "h2"],
  ["a heading, from its end", "## Title|\n", "h2"],
  ["plain text", "Some |text\n", "text"],
  ["bold", "Some **bo|ld** text\n", "bold text"],
  ["bold italic", "***bo|th***\n", "bold italic text"],
  ["struck out", "~~gone|~~\n", "strike text"],
  ["code", "`co|de`\n", "code text"],
  ["a link", "[li|nk](https://example.com)\n", "link text"],
  ["an address in angle brackets", "<https://exa|mple.com>\n", "link text"],
  ["a bare address", "See https://exa|mple.com\n", "link text"],
  ["brackets that aren't a link", "A [dra|ft] note\n", "text"],
  ["a footnote's mark", "A note[^|1]\n", "text"],
  ["the innermost list", "1. one\n   - two|\n", "bullet text"],
  ["a numbered list", "1. one|\n", "ordered text"],
  ["a task", "- [ ] do| it\n", "task text"],
  ["a quotation", "> quo|ted\n", "quote text"],
  ["a code block", "```\nco|de\n```\n", "codeblock"],
  ["nothing on an empty line", "One\n\n|\n", ""],
];
for (const [name, text, want] of formatCases) test(`the toolbar in the Markdown view shows ${name}`, () => assert.equal(formats(text), want));

test("the toolbar in the Markdown view shows a table", () => {
  const doc = "| a | b |\n| - | - |\n| c | d |\n";
  const state = EditorState.create({ doc, selection: { anchor: doc.indexOf("c") + 1 }, extensions: markdown({ base: markdownLanguage }) });
  ensureSyntaxTree(state, state.doc.length, 5000);
  assert.equal([...activeFormats(state)].join(" "), "table");
});

test("items nest and move out only on list lines", () => {
  assert.equal(inListItems(stateAt("- one\n- t|wo\n")), true);
  assert.equal(inListItems(stateAt("1. one\n\n   mo|re\n")), true);
  assert.equal(inListItems(stateAt("## Head|ing\n")), false);
  assert.equal(inListItems(stateAt("Para|graph\n\n- item\n")), false);
  assert.equal(inListItems(stateAt("- item\n\nPara|graph\n")), false);
  const across = EditorState.create({ doc: "- one\n\ntext\n", selection: { anchor: 2, head: 9 }, extensions: markdown({ base: markdownLanguage }) });
  ensureSyntaxTree(across, across.doc.length, 5000);
  assert.equal(inListItems(across), false, "every selected line");
});
