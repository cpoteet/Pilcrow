// Keeps what macOS changes while you type out of code and the Markdown view.
import { ViewPlugin, EditorView, Decoration } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";

// A correction you pick yourself sends the same event, but not right after a key.
let lastKey = 0;
addEventListener("keydown", () => (lastKey = Date.now()), true);
const isAutomatic = (event) => event.inputType === "insertReplacementText" && event.getTargetRanges().length > 0 && Date.now() - lastKey < 1000;

// WebKit moves the cursor as if the replacement had been made, so restore it.
let putBack = null;
function refuse(event, restore) {
  event.preventDefault();
  if (putBack) return;
  const timer = setTimeout(() => putBack());
  putBack = () => {
    clearTimeout(timer);
    for (const type of ["keydown", "beforeinput"]) removeEventListener(type, putBack, true);
    putBack = null;
    restore();
  };
  for (const type of ["keydown", "beforeinput"]) addEventListener(type, putBack, true);
}

// The cursor after the last letter, which the browser moves along with the text.
let caret = null;
addEventListener("keydown", () => (caret = null), true);
addEventListener(
  "input",
  (event) => {
    if (event.inputType !== "insertText" || !getSelection().rangeCount) return;
    const range = getSelection().getRangeAt(0).cloneRange();
    caret = { range, node: range.startContainer };
  },
  true,
);

// For the canvas's beforeinput.
export function refuseInCode(view, event) {
  if (!isAutomatic(event)) return false;
  const [range] = event.getTargetRanges();
  const from = view.posAtDOM(range.startContainer, range.startOffset);
  const to = view.posAtDOM(range.endContainer, range.endOffset);
  const { doc, schema } = view.state;
  const { parent, parentOffset } = doc.resolve(from);
  // An odd number of backticks before it: code that is still being typed.
  const unfinished = parent.textBetween(0, parentOffset).split("`").length % 2 === 0;
  if (!unfinished && !parent.type.spec.code && !doc.rangeHasMark(from, to, schema.marks.code)) return false;
  refuse(event, () => {
    // Once ProseMirror has drawn that text again, it knows better.
    if (caret?.range.startContainer !== caret?.node || !view.dom.contains(caret?.node)) return view.focus();
    getSelection().collapse(caret.node, caret.range.startOffset);
  });
  return true;
}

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
export const sourceTyping = [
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
