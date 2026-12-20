// The Markdown view, and all that needs CodeMirror. Only loadSource may import this.
import { EditorState, Annotation } from "@codemirror/state";
import { EditorView, ViewPlugin, Decoration, keymap, lineNumbers, drawSelection, highlightActiveLine } from "@codemirror/view";
import { history, defaultKeymap, historyKeymap, indentMore, indentLess, isolateHistory } from "@codemirror/commands";
import { SearchQuery, search, searchKeymap, setSearchQuery, searchPanelOpen, openSearchPanel, closeSearchPanel } from "@codemirror/search";
import { syntaxHighlighting, syntaxTree, HighlightStyle } from "@codemirror/language";
import { markdown, markdownLanguage, insertNewlineContinueMarkupCommand, deleteMarkupBackward } from "@codemirror/lang-markdown";
import { tags } from "@lezer/highlight";
import { h } from "./dom.js";
import { isAutomatic, refuse } from "./typing.js";
import { textChange } from "./source-commands.js";

export { undo, redo, undoDepth, redoDepth, indentMore, indentLess } from "@codemirror/commands";
export { findNext, findPrevious, replaceNext, replaceAll } from "@codemirror/search";

const fromCanvas = Annotation.define();

// Its own panel stays hidden, and only turns the highlighting on.
const sourceSearch = search({ top: true, createPanel: () => ({ dom: h("div", { hidden: true }) }) });

const sourceTheme = EditorView.theme({
  "&": { background: "transparent", color: "var(--ink)" },
  ".cm-gutters": { background: "transparent", color: "var(--soft)", border: "0", paddingLeft: "8px", opacity: 0.6 },
  ".cm-activeLine": { background: "color-mix(in srgb,var(--wash) 60%,transparent)" },
  ".cm-cursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { background: "var(--accentwash)!important" },
  ".cm-searchMatch": { background: "var(--match)!important", borderRadius: "2px" },
  ".cm-searchMatch-selected": { background: "var(--matchon)!important" },
  ".cm-panels": { background: "var(--bar)", color: "var(--ink)" },
  ".cm-textfield": { background: "var(--page)", borderColor: "var(--line)", fontSize: "14px" },
  ".cm-button": { background: "var(--wash)", borderColor: "var(--line)", fontSize: "13px" },
});

const sourceHighlight = HighlightStyle.define([
  { tag: tags.heading, fontWeight: "600" },
  { tag: tags.strong, fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.meta], color: "var(--accent)" },
  { tag: [tags.link, tags.url], color: "var(--accent)" },
  { tag: [tags.monospace, tags.comment], color: "var(--soft)" },
]);

const CODE = new Set(["FencedCode", "CodeBlock", "InlineCode", "HTMLBlock", "HTMLTag", "CommentBlock", "Comment", "URL", "Autolink"]);
const unchecked = Decoration.mark({ attributes: { spellcheck: "false" } });

function codeIn(view) {
  const found = [];
  for (const { from, to } of view.visibleRanges)
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        if (!CODE.has(node.name)) return;
        if (node.to > node.from && !(found.at(-1)?.from >= node.from)) found.push(unchecked.range(node.from, node.to));
        return false;
      },
    });
  return Decoration.set(found);
}

// Where the cursor will be: WebKit replaces before CodeMirror has read the key.
let typedTo = null;

// For the Markdown view: spelling is checked outside code, and nothing is replaced.
const sourceTyping = [
  ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = codeIn(view);
      }
      update(u) {
        if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = codeIn(u.view);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  ),
  EditorView.domEventHandlers({
    keydown() {
      typedTo = null;
      return false;
    },
    beforeinput(event, view) {
      if (event.inputType === "insertText" && event.data) typedTo = view.state.selection.main.from + event.data.length;
      if (!isAutomatic(event)) return false;
      const at = typedTo ?? view.state.selection.main.head;
      refuse(event, () => {
        view.dispatch({ selection: { anchor: Math.min(at, view.state.doc.length) } });
        const { node, offset } = view.domAtPos(view.state.selection.main.head);
        getSelection().collapse(node, offset);
      });
      return true;
    },
  }),
];

const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false });
const EMPTY_ITEM = /^[\s>]*([-*+]|\d+[.)])(\s+\[[ xX]\])?\s*$/;

// Return continues a list or quote, and on an empty item leaves it, as on the
// canvas. Leaving a list puts a blank line after it, or what is typed next
// would join its last item.
export function enterInMarkdown(view) {
  const { state } = view;
  const leaving = state.selection.ranges.length === 1 && EMPTY_ITEM.test(state.doc.lineAt(state.selection.main.head).text);
  let tr = null;
  if (!continueMarkup({ state, dispatch: (t) => (tr = t) })) return false;
  const now = tr.state;
  const line = now.doc.lineAt(now.selection.main.head);
  // In a quotation, the blank line keeps the quote's markers.
  const quote = /^[\s>]*$/.test(line.text) ? line.text : null;
  const content = (n) => now.doc.line(n).text.replace(/^[\s>]*/, "");
  if (!leaving || quote == null || line.number === 1 || !content(line.number - 1)) return view.dispatch(tr), true;
  // One step, so that Undo takes back the whole Return. Items after it get a
  // blank line too, or a paragraph typed here would take them in.
  const blank = quote.trimEnd() + now.lineBreak;
  const below = line.number < now.doc.lines && content(line.number + 1) ? [{ from: line.to, insert: now.lineBreak + quote.trimEnd() }] : [];
  view.dispatch({
    changes: tr.changes.compose(now.changes([{ from: line.from, insert: blank }, ...below])),
    selection: { anchor: line.to + blank.length },
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
}

// Whether either end of the selection is in a block of code, where Markdown is
// only text.
// at: just the place where something would go after it, instead.
export function inCode(state, at = null) {
  const tree = syntaxTree(state);
  const { from, to } = state.selection.main;
  const code = (pos, side) => {
    for (let node = tree.resolveInner(pos, side); node; node = node.parent) if (node.name === "FencedCode" || node.name === "CodeBlock") return true;
    return false;
  };
  // A fence that is never closed runs on to the end.
  const unclosed = (pos) => {
    for (let node = tree.resolveInner(pos, -1); node; node = node.parent)
      if (node.name === "FencedCode") return node.to === pos && node.getChildren("CodeMark").length < 2;
    return false;
  };
  return at != null ? code(at, 1) || unclosed(at) : [from, to].some((pos) => code(pos, -1) || code(pos, 1));
}

const FORMATS = {
  Paragraph: "text",
  Task: "text",
  StrongEmphasis: "bold",
  Emphasis: "italic",
  Strikethrough: "strike",
  InlineCode: "code",
  Autolink: "link",
  Blockquote: "quote",
  FencedCode: "codeblock",
  CodeBlock: "codeblock",
  Table: "table",
};

// The toolbar's commands that apply where the cursor is, as on the canvas: the
// block it is in, the innermost list, and the marks around it.
export function activeFormats(state) {
  const on = new Set();
  const { head } = state.selection.main;
  // At the start of a line, the line's own block, not the end of the one before.
  const side = head === state.doc.lineAt(head).from ? 1 : -1;
  let list = false;
  for (let node = syntaxTree(state).resolveInner(head, side); node; node = node.parent) {
    if (FORMATS[node.name]) on.add(FORMATS[node.name]);
    // A link has somewhere to go: [text] alone, or a footnote's [^1], doesn't.
    if (node.name === "Link" && (node.getChild("URL") || node.getChild("LinkLabel")) && state.sliceDoc(node.from, node.from + 2) !== "[^") on.add("link");
    if (node.name === "URL" && node.parent?.name !== "Link" && node.parent?.name !== "Image") on.add("link");
    const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(node.name);
    if (heading) on.add("h" + heading[1]);
    if (node.name === "ListItem" && !list) {
      list = true;
      on.add(node.getChild("Task") ? "task" : node.parent?.name === "OrderedList" ? "ordered" : "bullet");
    }
  }
  return on;
}

// Whether every line of the selection with text on it is in a list item.
export function inListItems(state) {
  const tree = syntaxTree(state);
  const { from, to } = state.selection.main;
  let any = false;
  for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
    const line = state.doc.line(n);
    const start = line.text.search(/\S/);
    if (start < 0) continue;
    let node = tree.resolveInner(line.from + start, 1);
    while (node && node.name !== "ListItem") node = node.parent;
    if (!node) return false;
    any = true;
  }
  return any;
}

// menuKeys: the shortcuts that belong to the menu bar. onEdit(): it was typed
// in. onSelect(update): its text, selection or focus changed.
export function createSource(parent, { menuKeys, onEdit, onSelect }) {
  // Nor may CodeMirror open or close a search panel of its own.
  const notInMenu = (binding) => !menuKeys.has(binding.mac || binding.key) && !(searchKeymap.includes(binding) && /^(F3|Escape)$/.test(binding.key));
  const extensions = [
    lineNumbers(),
    history(),
    drawSelection(),
    highlightActiveLine(),
    EditorView.lineWrapping,
    markdown({ base: markdownLanguage, addKeymap: false }),
    syntaxHighlighting(sourceHighlight),
    sourceSearch,
    sourceTyping,
    sourceTheme,
    EditorView.contentAttributes.of({ "aria-label": "Markdown source", spellcheck: "true" }),
    keymap.of([
      { key: "Enter", run: enterInMarkdown },
      { key: "Backspace", run: deleteMarkupBackward },
      ...[...defaultKeymap, ...searchKeymap, ...historyKeymap].filter(notInMenu),
      { key: "Tab", run: indentMore, shift: indentLess },
    ]),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && !u.transactions.some((tr) => tr.annotation(fromCanvas))) onEdit();
      if (u.docChanged || u.selectionSet || u.focusChanged) onSelect(u);
    }),
  ];
  const newState = (doc) => EditorState.create({ doc, extensions });
  return { view: new EditorView({ state: newState(""), parent }), newState };
}

// Bring the text up to date with the canvas, with the smallest possible change.
export function syncText(view, want) {
  const now = view.state.doc.toString();
  if (now !== want) view.dispatch({ changes: textChange(now, want), annotations: fromCanvas.of(true) });
}

// The next change is undone on its own.
export const isolate = (view) => view.dispatch({ annotations: isolateHistory.of("full") });

export const scrollToTop = (pos) => EditorView.scrollIntoView(pos, { y: "start", yMargin: 20 });
// Scroll so that pos stands down from the top of the view, or in the middle.
export const scrollToDown = (pos, down) =>
  EditorView.scrollIntoView(pos, down == null ? { y: "center" } : { y: "start", yMargin: down });

// Mark every match of a search, or none without one.
export function showMatches(view, spec) {
  if (spec) {
    if (!searchPanelOpen(view.state)) openSearchPanel(view);
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery(spec)) });
  } else if (searchPanelOpen(view.state)) closeSearchPanel(view);
}

export const matches = (view, spec) => new SearchQuery(spec).getCursor(view.state);
