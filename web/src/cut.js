import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from "prosemirror-state";
import { Fragment, Slice } from "prosemirror-model";
import { dropPoint } from "prosemirror-transform";
import { CellSelection, TableMap, removeColumn } from "prosemirror-tables";

const LISTS = new Set(["bullet_list", "ordered_list"]);
const PROSE = new Set(["paragraph", "heading"]);
const CELL_PARTS = new Set(["table_row", "table_cell", "table_header"]);

// From node(d)'s children i..j, the outermost run of whole blocks that can go without breaking what holds them.
function removable($pos, d, i, j) {
  for (;;) {
    const parent = $pos.node(d);
    if (CELL_PARTS.has(parent.type.name)) return null;
    if (parent.type.name === "list_item" && i === 0 && j < parent.childCount - 1) return null;
    if (d === 0 || parent.canReplace(i, j + 1)) return { from: $pos.posAtIndex(i, d), to: $pos.posAtIndex(j + 1, d), parent };
    if (i !== 0 || j !== parent.childCount - 1) return null;
    d--;
    i = j = $pos.index(d);
  }
}

// The blocks, rows or columns whose whole text the selection covers (see CLAUDE.md, cut.js).
export function wholeRange(selection) {
  if (selection instanceof CellSelection) return wholeCells(selection);
  const alone = selection instanceof NodeSelection && selection.node.isInline && selection.$from.parent.childCount === 1;
  if (!(selection instanceof TextSelection || alone) || selection.empty) return null;
  let { $from, $to } = selection;
  const doc = $from.doc;
  // Only the ends of blocks between two positions, nothing that takes up room.
  const bare = (a, b) => {
    let clean = true;
    doc.nodesBetween(a, b, (node, pos) => (clean &&= pos < a || pos + node.nodeSize > b));
    return clean;
  };
  if ($to.parentOffset === 0 && $to.depth > 0) {
    const back = Selection.findFrom(doc.resolve($to.before()), -1, true);
    if (back && back.$head.pos > $from.pos && bare(back.$head.pos, $to.pos)) $to = back.$head;
  }
  if ($from.parentOffset === $from.parent.content.size && $from.depth > 0) {
    const ahead = Selection.findFrom(doc.resolve($from.after()), 1, true);
    if (ahead && ahead.$head.pos < $to.pos && bare($from.pos, ahead.$head.pos)) $from = ahead.$head;
  }
  if ($from.pos >= $to.pos) return null;
  const startOf = ($p, d) => $p.pos - $p.start(d) === $p.depth - d;
  const endOf = ($p, d) => $p.end(d) - $p.pos === $p.depth - d;
  let range;
  if ($from.sameParent($to)) {
    if (!startOf($from, $from.depth) || !endOf($to, $to.depth)) return null;
    const d = $from.depth - 1;
    range = removable($from, d, $from.index(d), $from.index(d));
  } else {
    // From a block's start, or the end of the one before; to a block's end, or the start of the one after.
    const d = $from.sharedDepth($to.pos);
    let i = $from.index(d);
    let j = $to.index(d);
    if (!startOf($from, d + 1)) {
      if (!endOf($from, d + 1)) return null;
      i++;
    }
    if (!endOf($to, d + 1)) {
      if (!startOf($to, d + 1)) return null;
      j--;
    }
    if (i > j) return null;
    range = removable($from, d, i, j);
  }
  if (!range) return null;
  let prose = true;
  doc.nodesBetween(range.from, range.to, (node, pos) => {
    if (pos < range.from) return true;
    prose &&= PROSE.has(node.type.name);
    return false;
  });
  return { ...range, prose };
}

// A whole table, or whole rows of one, as a range of blocks; whole columns as { table, columns }.
function wholeCells(selection) {
  const $cell = selection.$anchorCell;
  const tableStart = $cell.start(-1);
  const map = TableMap.get($cell.node(-1));
  const rect = map.rectBetween($cell.pos - tableStart, selection.$headCell.pos - tableStart);
  const rows = selection.isRowSelection();
  const columns = selection.isColSelection();
  if (rows && columns) {
    const $table = $cell.doc.resolve(tableStart - 1);
    const range = removable($table, $table.depth, $table.index(), $table.index());
    return range && { ...range, prose: false };
  }
  if (rows) return { ...removable($cell, $cell.depth - 1, rect.top, rect.bottom - 1), prose: false };
  if (columns) return { table: tableStart - 1, columns: [rect.left, rect.right], prose: false };
  return null;
}

// The clipboard's copy of a range: blocks as themselves, list items in their list, rows in their table.
function rangeSlice(doc, range) {
  const content = doc.slice(range.from, range.to).content;
  if (LISTS.has(range.parent.type.name) || range.parent.type.name === "table")
    return new Slice(Fragment.from(range.parent.copy(content)), 1, 1);
  return new Slice(content, 0, 0);
}

// Lists pasted into a list item become its siblings, except a whole list at its end, which nests.
export function pasteItems(state, slice) {
  const items = [];
  const open = slice.openStart === 1 && slice.openEnd === 1 && slice.content.childCount === 1;
  if (open && LISTS.has(slice.content.firstChild.type.name)) slice.content.firstChild.forEach((item) => items.push(item));
  else if (!slice.openStart && !slice.openEnd)
    slice.content.forEach((node) => (LISTS.has(node.type.name) ? node.forEach((item) => items.push(item)) : items.push(null)));
  if (!items.length || items.includes(null)) return null;
  const tr = state.tr.deleteSelection();
  const $pos = tr.selection.$from;
  let d = $pos.depth;
  while (d > 0 && $pos.node(d).type.name !== "list_item") d--;
  if (!d || !$pos.parent.isTextblock) return null;
  const content = Fragment.from(items);
  if (!$pos.parent.content.size && $pos.node(d).childCount === 1) {
    tr.replaceWith($pos.before(d), $pos.after(d), content);
    return tr.setSelection(TextSelection.near(tr.doc.resolve($pos.before(d) + content.size), -1));
  }
  const atEnd = $pos.parentOffset === $pos.parent.content.size && $pos.end(d) - $pos.pos === $pos.depth - d;
  const atStart = $pos.parentOffset === 0 && $pos.pos - $pos.start(d) === $pos.depth - d;
  if (atEnd && !open) return null;
  let at = atEnd ? $pos.after(d) : $pos.before(d);
  if (!atEnd && !atStart) {
    tr.split($pos.pos, $pos.depth - d + 1);
    at = $pos.pos + ($pos.depth - d + 1);
  }
  tr.insert(at, content);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(at + content.size), -1));
}

// The nodes a slice is open through on one side, from the outside in.
function openTypes(slice, side) {
  const types = [];
  let node = side < 0 ? slice.content.firstChild : slice.content.lastChild;
  for (let i = 0; i < (side < 0 ? slice.openStart : slice.openEnd) && node; i++) {
    types.push(node.type);
    node = side < 0 ? node.firstChild : node.lastChild;
  }
  return types;
}

const within = ($pos, types) =>
  types.length <= $pos.depth && types.every((type, i) => $pos.node($pos.depth - types.length + 1 + i).type === type);

// Text from inside a list or quote, pasted into the same kind, goes in without a second list or quote around it.
export function pasteInPlace(state, slice) {
  const { $from, $to } = state.selection;
  if (!slice.openStart || !slice.openEnd || !$from.parent.isTextblock || !$to.parent.isTextblock) return null;
  const start = openTypes(slice, -1);
  const end = openTypes(slice, 1);
  if (start.length < 2 || !within($from, start) || !within($to, end)) return null;
  const tr = state.tr.replace($from.pos, $to.pos, slice);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map($to.pos))));
}

// Blocks pasted into a table cell, which holds one line of text, go in as that text; one paragraph keeps its marks.
export function pasteIntoCell(state, slice) {
  const { $from, $to } = state.selection;
  if (!CELL_PARTS.has($from.node(-1)?.type.name) || !$from.sameParent($to)) return null;
  const first = slice.content.firstChild;
  if (!first || first.type.name === "table" || first.type.name === "table_row") return null;
  let blocks = slice.content.childCount > 1 || (first.isBlock && !slice.openStart);
  slice.content.descendants((node) => {
    blocks ||= node.isBlock && node.type.name !== "paragraph";
    return !blocks;
  });
  if (!blocks) return null;
  if (slice.content.childCount === 1 && first.type.name === "paragraph") return state.tr.replaceSelection(new Slice(first.content, 0, 0));
  return state.tr.insertText(slice.content.textBetween(0, slice.content.size, " ", " ").replace(/\s+/g, " ").trim());
}

// Cells cut from part of a table leave the cursor in the first of them, where pasting puts them back.
function cellsCut(selection, state) {
  const tableStart = selection.$anchorCell.start(-1);
  const map = TableMap.get(selection.$anchorCell.node(-1));
  const rect = map.rectBetween(selection.$anchorCell.pos - tableStart, selection.$headCell.pos - tableStart);
  const first = tableStart + map.map[rect.top * map.width + rect.left];
  return state.tr.setSelection(TextSelection.near(state.doc.resolve(first + 1)));
}

const key = new PluginKey("cutWhole");
let cutting = false;
let copiedText = null;
let lines = null;
const KEPT = ["level", "lang", "src", "checked", "start"];
// What a slice holds, as far as a trip through the clipboard keeps it: blocks, marks, text and the attributes that matter.
export function textOf(slice) {
  const out = [];
  slice.content.descendants((node) => {
    const attrs = KEPT.filter((name) => node.attrs[name] != null).map((name) => `${name}=${node.attrs[name]}`);
    out.push(node.isText ? `${node.marks.map((m) => m.type.name).join("+")}:${node.text}` : `<${node.type.name}${attrs.length ? " " + attrs.join(" ") : ""}>`);
  });
  return out.join("");
}

// After a cut, the cursor goes to the nearest text that isn't code, or an empty line left for it.
function landing(tr, at) {
  const $at = tr.doc.resolve(at);
  for (const dir of [-1, 1]) {
    const found = Selection.findFrom($at, dir, true);
    if (found && !found.$head.parent.type.spec.code) return tr.setSelection(found);
  }
  const paragraph = tr.doc.type.schema.nodes.paragraph;
  const wrap = $at.parent.contentMatchAt($at.index()).findWrapping(paragraph);
  if (!wrap) return tr.setSelection(TextSelection.near($at, -1));
  tr.insert(at, wrap.reduceRight((inner, type) => type.create(null, inner), paragraph.create()));
  return tr.setSelection(TextSelection.create(tr.doc, at + wrap.length + 1));
}

// What a cut took away, put back exactly when it is pasted where the cut left the cursor.
export function restore(state, slice) {
  const put = key.getState(state);
  if (!put || !state.selection.empty || state.selection.head !== put.cursor || textOf(slice) !== put.text) return null;
  if (!state.doc.slice(put.from, put.to).content.eq(put.expect)) return null;
  const tr = state.tr.replaceWith(put.from, put.to, put.content);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(put.from + put.content.size), -1));
}

// The clipboard's copy of a selection: whole blocks as themselves, except prose that is only copied.
export function copiedSlice(state, slice, cut, range = wholeRange(state.selection)) {
  return !range || range.columns || (range.prose && !cut) ? slice : rangeSlice(state.doc, range);
}

// Whole rows or columns pasted into a table go in beside the cursor's, before it from a cell's start.
export function pasteLines(state, slice, kind) {
  const { $head } = state.selection;
  let d = $head.depth;
  while (d > 0 && $head.node(d).type.name !== "table") d--;
  if (!d || $head.depth < d + 2) return null;
  const table = $head.node(d);
  const tableStart = $head.start(d);
  const map = TableMap.get(table);
  const rect = map.findCell($head.before(d + 2) - tableStart);
  const before = $head.pos === $head.start(d + 3);
  const rows = [];
  slice.content.descendants((node) => {
    if (node.type.name === "table_row") rows.push(node);
    return !rows.length || node.type.name !== "table_row";
  });
  if (!rows.length) return null;
  const tr = state.tr;
  const rowStart = (r) => tableStart + (r < map.height ? map.positionAt(r, 0, table) - 1 : table.content.size);
  if (kind === "rows") {
    const at = rowStart(before ? rect.top : rect.bottom);
    tr.insert(at, rows);
    return tr.setSelection(TextSelection.near(tr.doc.resolve(at + Fragment.from(rows).size), -1));
  }
  const col = before ? rect.left : rect.right;
  const empty = () => table.type.schema.nodes.table_cell.createAndFill();
  const width = Math.max(...rows.map((row) => row.childCount));
  const blank = () => Fragment.from(Array.from({ length: width }, empty));
  for (let r = rows.length - 1; r >= map.height; r--) {
    const pad = Array.from({ length: col }, empty);
    tr.insert(rowStart(map.height), rows[r].type.create(null, Fragment.from(pad).append(rows[r].content)));
  }
  for (let r = map.height - 1; r >= 0; r--) {
    const cells = r < rows.length ? rows[r].content : blank();
    tr.insert(col < map.width ? tableStart + map.positionAt(r, col, table) : rowStart(r + 1) - 1, cells);
  }
  const after = tr.doc.nodeAt(tableStart - 1);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(tableStart + TableMap.get(after).positionAt(0, col, after) + 1)));
}

// Dragging whole blocks moves them, leaving nothing of them where they were.
export function moveBlocks(state, range, pos) {
  const slice = rangeSlice(state.doc, range);
  const at = dropPoint(state.doc, pos, slice) ?? pos;
  if (at >= range.from && at <= range.to) return null;
  const tr = state.tr.delete(range.from, range.to);
  const to = tr.mapping.map(at);
  const single = !slice.openStart && !slice.openEnd && slice.content.childCount === 1 ? slice.content.firstChild : null;
  if (single) tr.replaceRangeWith(to, to, single);
  else tr.replaceRange(to, to, slice);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.slice(1).map(to)), -1));
}

// A cut of whole blocks, rows or columns removes them, and the clipboard holds them as themselves.
export const cutWhole = new Plugin({
  key,
  state: {
    init: () => null,
    apply(tr, put) {
      const next = tr.getMeta(key);
      if (next !== undefined) return next;
      if (!put || !tr.docChanged) return put;
      const from = tr.mapping.mapResult(put.from, 1);
      const to = tr.mapping.mapResult(put.to, -1);
      if (from.deletedAcross || to.deletedAcross) return null;
      return { ...put, from: from.pos, to: Math.max(from.pos, to.pos), cursor: tr.mapping.map(put.cursor, -1) };
    },
  },
  props: {
    handleDOMEvents: {
      cut: (view) => {
        cutting = !view.state.selection.empty;
        return false;
      },
    },
    transformCopied(slice, view) {
      const range = slice.eq(view.state.selection.content()) ? wholeRange(view.state.selection) : null;
      const out = copiedSlice(view.state, slice, cutting, range);
      cutting = false;
      copiedText = textOf(out);
      const kind = range?.columns ? "columns" : range?.parent.type.name === "table" ? "rows" : null;
      lines = kind && { kind, text: copiedText };
      return out;
    },
    handleDrop(view, event, _slice, moved) {
      const range = moved && !view.dragging?.node && wholeRange(view.state.selection);
      const at = range && !range.columns && view.posAtCoords({ left: event.clientX, top: event.clientY });
      if (!at) return false;
      const tr = moveBlocks(view.state, range, at.pos);
      if (tr) view.dispatch(tr.scrollIntoView().setMeta("uiEvent", "drop"));
      return true;
    },
    handlePaste(view, _event, slice) {
      const { state } = view;
      const copied = lines && textOf(slice) === lines.text ? lines.kind : null;
      const tr =
        restore(state, slice) ??
        (copied && pasteLines(state, slice, copied)) ??
        pasteIntoCell(state, slice) ??
        pasteItems(state, slice) ??
        pasteInPlace(state, slice);
      if (tr) view.dispatch(tr.scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste").setMeta(key, null));
      return !!tr;
    },
  },
  appendTransaction(transactions, old, state) {
    if (transactions.length !== 1 || transactions[0].getMeta("uiEvent") !== "cut") return null;
    const range = wholeRange(old.selection);
    if (!range) return old.selection instanceof CellSelection ? cellsCut(old.selection, state) : null;
    const [cut] = transactions;
    const tr = state.tr;
    for (let i = cut.steps.length - 1; i >= 0; i--) tr.step(cut.steps[i].invert(cut.docs[i]));
    const text = copiedText ?? textOf(old.selection.content());
    copiedText = null;
    let put;
    if (range.columns) {
      const table = tr.doc.nodeAt(range.table);
      for (let col = range.columns[1] - 1; col >= range.columns[0]; col--) {
        const now = tr.doc.nodeAt(range.table);
        removeColumn(tr, { map: TableMap.get(now), table: now, tableStart: range.table + 1 }, col);
      }
      const after = tr.doc.nodeAt(range.table);
      tr.setSelection(TextSelection.near(tr.doc.resolve(range.table + 1)));
      put = { from: range.table, to: range.table + after.nodeSize, expect: Fragment.from(after), content: Fragment.from(table) };
    } else {
      const content = tr.doc.slice(range.from, range.to).content;
      const left = tr.doc.content.size - content.size;
      tr.delete(range.from, range.to);
      const at = tr.mapping.slice(cut.steps.length).map(range.from, -1);
      landing(tr, at);
      const filler = tr.doc.content.size - left;
      put = { from: at, to: at + filler, expect: tr.doc.slice(at, at + filler).content, content };
    }
    return tr.setMeta(key, { ...put, text, cursor: tr.selection.head });
  },
});
