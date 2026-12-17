import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { insertBlockText, insertDivider, markdownTable, setLinePrefix, wrapSelection, insertFootnoteText, imageMarkdown } from "../src/source-commands.js";

// A block put into the Markdown where | is, and where the cursor is then.
// A selection is between [ and ].
function insert(marked, command) {
  const at = marked.indexOf("|");
  const from = marked.indexOf("[["), to = marked.indexOf("]]");
  const doc = from >= 0 ? marked.replace("[[", "").replace("]]", "") : marked.replace("|", "");
  const view = {
    state: EditorState.create({ doc, selection: from >= 0 ? { anchor: from, head: to - 2 } : { anchor: at } }),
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

const heading = setLinePrefix(() => "# ");
const prefixCases = [
  ["on an empty line, the cursor goes after the marker", "one\n\n|", heading, "one\n\n# |"],
  ["at the start of a line of text", "|Title\n", heading, "# |Title\n"],
  ["in the middle of the text, the cursor stays put", "Ti|tle\n", heading, "# Ti|tle\n"],
  ["replacing a marker the cursor is in", "#|# Title\n", heading, "# |Title\n"],
  ["taking a heading away", "# |Title\n", heading, "|Title\n"],
  ["a list item keeps its indent", "  |item\n", setLinePrefix(() => "- "), "  - |item\n"],
];
for (const [name, text, command, want] of prefixCases) test(`a line marker in the Markdown view: ${name}`, () => assert.equal(insert(text, command), want));

// Where the selection ends up, between [[ and ]].
function select(marked, command) {
  const from = marked.indexOf("[["), to = marked.indexOf("]]") - 2;
  const view = {
    state: EditorState.create({ doc: marked.replace("[[", "").replace("]]", ""), selection: { anchor: from, head: to } }),
    dispatch: (spec) => (view.state = view.state.update(spec).state),
  };
  command(view);
  const text = view.state.doc.toString();
  const { from: a, to: b } = view.state.selection.main;
  return text.slice(0, a) + "[[" + text.slice(a, b) + "]]" + text.slice(b);
}

const italic = wrapSelection("*"), bold = wrapSelection("**");
const starCases = [
  ["italic on a bold word makes it bold italic", "**[[word]]**", italic, "***[[word]]***"],
  ["italic off a bold italic word leaves it bold", "***[[word]]***", italic, "**[[word]]**"],
  ["bold off a bold italic word leaves it italic", "***[[word]]***", bold, "*[[word]]*"],
  ["bold on an italic word", "*[[word]]*", bold, "***[[word]]***"],
  ["italic off", "a *[[word]]* b", italic, "a [[word]] b"],
  ["bold off", "**[[word]]**", bold, "[[word]]"],
];
for (const [name, text, command, want] of starCases) test(`in the Markdown view, ${name}`, () => assert.equal(select(text, command), want));

test("a link made from selected text has the address selected, to type over", () => {
  assert.equal(select("See [[here]].", wrapSelection("[", "](https://)", "text", [2, 10])), "See [here]([[https://]]).");
  assert.equal(select("See [[]].", wrapSelection("[", "](https://)", "text", [2, 10])), "See [[[text]]](https://).");
});

const footnoteCases = [
  ["after a word, with the note at the end", "One|\n\nTwo\n", "One[^1]\n\nTwo\n\n[^1]: |"],
  ["at the very end", "One|", "One[^1]\n\n[^1]: |"],
  ["in a document that ends in a blank line", "One| two\n\n", "One[^1] two\n\n[^1]: |"],
  ["numbered after the ones there are", "A[^1] B|\n\n[^1]: x\n", "A[^1] B[^2]\n\n[^1]: x\n\n[^2]: |"],
];
for (const [name, text, want] of footnoteCases) test(`a footnote in the Markdown view: ${name}`, () => assert.equal(insert(text, insertFootnoteText), want));

test("an image's Markdown keeps its description and address intact", () => {
  assert.equal(imageMarkdown("pics/a.png", "A cat"), "![A cat](pics/a.png)");
  assert.equal(imageMarkdown("pics/a (1).png", "[x]"), "![\\[x\\]](<pics/a (1).png>)");
  assert.equal(imageMarkdown("pics/a>b.png", "*required* | B"), "![\\*required\\* \\| B](pics/a%3Eb.png)");
});
