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

// Wrap the selection in markers, or unwrap it when it already is.
export const wrapSelection = (open, close = open, placeholder = "text") => (view) => {
  const state = view.state;
  const sel = state.selection.main;
  const selected = state.sliceDoc(sel.from, sel.to);
  if (
    selected &&
    state.sliceDoc(sel.from - open.length, sel.from) === open &&
    state.sliceDoc(sel.to, sel.to + close.length) === close
  ) {
    view.dispatch({
      changes: [
        { from: sel.from - open.length, to: sel.from },
        { from: sel.to, to: sel.to + close.length },
      ],
    });
    return;
  }
  const inner = selected || placeholder;
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: open + inner + close },
    selection: { anchor: sel.from + open.length, head: sel.from + open.length + inner.length },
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
  view.dispatch({
    changes: lines.map(([line, m, want]) => ({
      from: line.from + m[1].length,
      to: line.from + m[0].length,
      insert: all ? "" : want,
    })),
  });
};

// Insert a block of Markdown after the current line, on its own paragraph.
export const insertBlockText = (block) => (view) => {
  const state = view.state;
  const line = state.doc.lineAt(state.selection.main.to);
  const gap = line.text.trim() ? "\n\n" : "";
  view.dispatch({
    changes: { from: line.to, insert: gap + block + "\n" },
    selection: { anchor: line.to + (gap + block).length },
  });
};

export const markdownTable = (rows, cols) => {
  const row = (cell) => "| " + Array(cols).fill(cell).join(" | ") + " |";
  return [row("   "), row("---"), ...Array(rows - 1).fill(row("   "))].join("\n");
};

export const insertFootnoteText = (view) => {
  let n = 1;
  while (view.state.doc.toString().includes(`[^${n}]`)) n++;
  const at = view.state.selection.main.to;
  const end = view.state.doc.length;
  view.dispatch({
    changes: [
      { from: at, insert: `[^${n}]` },
      { from: end, insert: `\n\n[^${n}]: Note` },
    ],
  });
};
