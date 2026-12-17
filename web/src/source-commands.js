// Toolbar commands for the Markdown view, acting on CodeMirror.

import { clearMarkdown } from "./clear.js";

// The smallest change that turns one text into another.
export function textChange(now, want) {
  const min = Math.min(now.length, want.length);
  let start = 0;
  while (start < min && now[start] === want[start]) start++;
  let end = 0;
  while (end < min - start && now[now.length - 1 - end] === want[want.length - 1 - end]) end++;
  return { from: start, to: now.length - end, insert: want.slice(start, want.length - end) };
}

export const clearSource = (view) => {
  const { from, to } = view.state.selection.main;
  const now = view.state.doc.toString();
  const want = clearMarkdown(now, from, to);
  if (want !== now) view.dispatch({ changes: textChange(now, want), userEvent: "input" });
};

// How many * stand on each side of from..to, the fewer of the two.
function stars(state, from, to) {
  const before = /\**$/.exec(state.sliceDoc(Math.max(0, from - 3), from))[0].length;
  const after = /^\**/.exec(state.sliceDoc(to, to + 3))[0].length;
  return Math.min(before, after);
}

// Wrap the selection in markers, or unwrap it when it already is.
// address: where in close to put the cursor when there was text to wrap.
export const wrapSelection = (open, close = open, placeholder = "text", address = null) => (view) => {
  const state = view.state;
  const sel = state.selection.main;
  const selected = state.sliceDoc(sel.from, sel.to);
  // Among stars, * is there when there are one or three, and ** when two or three.
  const n = open === close && /^\*+$/.test(open) ? stars(state, sel.from, sel.to) : -1;
  const wrapped =
    n < 0 ? state.sliceDoc(sel.from - open.length, sel.from) === open && state.sliceDoc(sel.to, sel.to + close.length) === close : open === "*" ? n % 2 === 1 : n >= 2;
  if (selected && wrapped) {
    view.dispatch({
      changes: [
        { from: sel.from - open.length, to: sel.from },
        { from: sel.to, to: sel.to + close.length },
      ],
    });
    return;
  }
  const inner = selected || placeholder;
  const start = sel.from + open.length;
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: open + inner + close },
    selection:
      selected && address
        ? { anchor: start + inner.length + address[0], head: start + inner.length + address[1] }
        : { anchor: start, head: start + inner.length },
  });
};

const LINE_PREFIX = /^(\s*)(#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?)?/;

// Give every selected line this prefix (replacing any heading, list or quote
// marker), or remove it when every line already has it. prefix(i) is the
// prefix for the i-th line.
export const setLinePrefix = (prefix) => (view) => {
  const state = view.state;
  const sel = state.selection.main;
  const first = state.doc.lineAt(sel.from).number;
  const last = state.doc.lineAt(sel.to).number;
  const lines = [];
  let all = true;
  for (let n = first; n <= last; n++) {
    const line = state.doc.line(n);
    const m = LINE_PREFIX.exec(line.text);
    const want = prefix(n - first);
    lines.push([line, m, want]);
    if ((m[2] || "") !== want) all = false;
  }
  const changes = state.changes(
    lines.map(([line, m, want]) => ({
      from: line.from + m[1].length,
      to: line.from + m[0].length,
      insert: all ? "" : want,
    })),
  );
  // A cursor in or before a line's marker goes after the new one, ready to type.
  const place = (pos) => {
    const hit = lines.find(([line, m]) => pos >= line.from && pos <= line.from + m[0].length);
    return hit ? changes.mapPos(hit[0].from + hit[1][0].length, 1) : changes.mapPos(pos);
  };
  view.dispatch({ changes, selection: { anchor: place(sel.anchor), head: place(sel.head) } });
};

// Insert a block of Markdown after the current line, or in place of an empty one,
// apart from the text around it: --- right under a line makes it a heading.
// An indent on the empty one stays, as it can mean that this is inside a list.
// caret: where in the block to put the cursor, rather than on the line after it.
export const insertBlockText = (block, caret) => (view) => {
  const { doc, selection } = view.state;
  const line = doc.lineAt(selection.main.to);
  const textAt = (n) => n > 0 && n <= doc.lines && !!doc.line(n).text.trim();
  const empty = !textAt(line.number);
  const before = !empty ? "\n\n" : textAt(line.number - 1) ? "\n" : "";
  const after = line.number === doc.lines || textAt(line.number + 1) ? "\n" : "";
  const indented = (text) => (empty ? text.replace(/^/gm, line.text) : text);
  const from = empty ? line.from : line.to;
  view.dispatch({
    changes: { from, to: line.to, insert: before + indented(block) + after },
    selection: { anchor: from + before.length + (caret == null ? indented(block).length + 1 : indented(block.slice(0, caret)).length) },
  });
};

// On the first line --- would open front matter, if there is another further down.
export const insertDivider = (view) => {
  const { doc, selection } = view.state;
  const first = doc.lineAt(selection.main.to).number === 1 && !doc.line(1).text.trim();
  insertBlockText(first ? "***" : "---")(view);
};

export const markdownTable = (rows, cols) => {
  const row = (cell) => "| " + Array(cols).fill(cell).join(" | ") + " |";
  return [row("   "), row("---"), ...Array(rows - 1).fill(row("   "))].join("\n");
};

// The mark where the cursor is, and its note at the end, where the cursor goes.
export const insertFootnoteText = (view) => {
  const text = view.state.doc.toString();
  let n = 1;
  while (text.includes(`[^${n}]`)) n++;
  const at = view.state.selection.main.to;
  const end = text.length;
  // A blank line before the note, counting the line breaks the text ends with.
  const ending = at === end ? 0 : /\n*$/.exec(text)[0].length;
  const note = "\n\n".slice(Math.min(ending, 2)) + `[^${n}]: `;
  view.dispatch({
    changes: [
      { from: at, insert: `[^${n}]` },
      { from: end, insert: note },
    ],
    selection: { anchor: end + `[^${n}]`.length + note.length },
    scrollIntoView: true,
  });
};

// An image's Markdown, for the Markdown view.
export function imageMarkdown(src, alt) {
  const description = alt.replace(/[\\`*_[\]<>|~&!#]/g, "\\$&");
  const address = src.replace(/</g, "%3C").replace(/>/g, "%3E");
  return `![${description}](${/[\s()]/.test(address) ? `<${address}>` : address})`;
}
