// Keeps what macOS changes while you type out of code and the Markdown view.
// The Markdown view's part is in source-view.js.

// A correction you pick yourself sends the same event, but not right after a key.
let lastKey = 0;
addEventListener("keydown", () => (lastKey = Date.now()), true);
export const isAutomatic = (event) => event.inputType === "insertReplacementText" && event.getTargetRanges().length > 0 && Date.now() - lastKey < 1000;

// WebKit moves the cursor as if the replacement had been made, so restore it.
let putBack = null;
export function refuse(event, restore) {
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
