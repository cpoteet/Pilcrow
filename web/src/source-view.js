// The Markdown view, and all that needs CodeMirror. Only loadSource may import this.
import { EditorState, Annotation } from "@codemirror/state";
import { EditorView, ViewPlugin, Decoration, keymap, lineNumbers, drawSelection, highlightActiveLine } from "@codemirror/view";
import { history, defaultKeymap, historyKeymap, indentMore, indentLess, isolateHistory } from "@codemirror/commands";
import { SearchQuery, search, searchKeymap, setSearchQuery, searchPanelOpen, openSearchPanel, closeSearchPanel } from "@codemirror/search";
import { syntaxHighlighting, syntaxTree, HighlightStyle } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";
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
    markdown(),
    syntaxHighlighting(sourceHighlight),
    sourceSearch,
    sourceTyping,
    sourceTheme,
    EditorView.contentAttributes.of({ "aria-label": "Markdown source", spellcheck: "true" }),
    keymap.of([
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

// Mark every match of a search, or none without one.
export function showMatches(view, spec) {
  if (spec) {
    if (!searchPanelOpen(view.state)) openSearchPanel(view);
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery(spec)) });
  } else if (searchPanelOpen(view.state)) closeSearchPanel(view);
}

export const matches = (view, spec) => new SearchQuery(spec).getCursor(view.state);
