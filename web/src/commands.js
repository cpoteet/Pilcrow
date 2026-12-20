// Editing commands for the canvas.
import { Selection, TextSelection, NodeSelection } from "prosemirror-state";
import { liftTarget } from "prosemirror-transform";
import { NodeRange } from "prosemirror-model";
import { setBlockType, toggleMark, wrapIn, exitCode } from "prosemirror-commands";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import {
  addRowAfter,
  addRowBefore,
  addColumnAfter,
  addColumnBefore,
  deleteRow,
  deleteColumn,
  deleteTable,
  goToNextCell,
  isInTable,
  selectedRect,
  TableMap,
} from "prosemirror-tables";
import { schema, nodes, marks } from "./schema.js";
import { clearMarks } from "./clear.js";

// The nearest ancestor of the cursor whose type is in `names`.
export const ancestor = (state, names) => {
  const $from = state.selection.$from;
  for (let d = $from.depth; d > 0; d--) {
    if (names.includes($from.node(d).type.name))
      return { d, node: $from.node(d), pos: $from.before(d), start: $from.start(d), end: $from.end(d) };
  }
  return null;
};

export const setBlock = (type, attrs) => (state, dispatch) =>
  setBlockType(type, attrs)(state, dispatch && ((tr) => dispatch(tr.scrollIntoView())));

export const toggle = (name) => toggleMark(marks[name]);

// Pressing a heading button on a heading of that level turns it back into text.
export const toggleHeading = (level) => (state, dispatch) => {
  const parent = state.selection.$from.parent;
  return parent.type === nodes.heading && parent.attrs.level === level
    ? setBlock(nodes.paragraph)(state, dispatch)
    : setBlock(nodes.heading, { level })(state, dispatch);
};

// "bullet", "ordered", "task" or null.
export const listKind = (state) => {
  const item = ancestor(state, ["list_item"]);
  if (!item) return null;
  if (item.node.attrs.checked != null) return "task";
  return state.selection.$from.node(item.d - 1).type === nodes.ordered_list ? "ordered" : "bullet";
};

export const liftItem = liftListItem(nodes.list_item);
export const sinkItem = sinkListItem(nodes.list_item);
const splitItem = splitListItem(nodes.list_item);

// Make a list of this kind, convert the list the cursor is in, or (when it is
// already this kind) leave it.
export const toggleList = (kind) => (state, dispatch, view) => {
  const item = ancestor(state, ["list_item"]);
  const listType = kind === "ordered" ? nodes.ordered_list : nodes.bullet_list;
  if (item) {
    if (listKind(state) === kind) return liftItem(state, dispatch);
    const $from = state.selection.$from;
    const list = $from.node(item.d - 1);
    const listPos = $from.before(item.d - 1);
    const tr = state.tr;
    if (list.type !== listType) tr.setNodeMarkup(listPos, listType, { tight: list.attrs.tight });
    list.forEach((child, offset) => {
      const checked = kind === "task" ? (child.attrs.checked ?? false) : null;
      if (child.attrs.checked !== checked) tr.setNodeMarkup(listPos + 1 + offset, null, { checked });
    });
    if (dispatch) dispatch(tr);
    return true;
  }
  // Headings and code become a paragraph first.
  if (view && state.selection.$from.parent.type !== nodes.paragraph && state.selection.$from.parent.isTextblock) {
    setBlockType(nodes.paragraph)(state, dispatch);
    state = view.state;
  }
  return wrapInList(listType, { tight: true })(
    state,
    dispatch &&
      ((tr) => {
        if (kind === "task") {
          const { from, to } = tr.selection;
          tr.doc.nodesBetween(from, to, (node, pos) => {
            if (node.type === nodes.list_item && node.attrs.checked == null) tr.setNodeMarkup(pos, null, { checked: false });
          });
        }
        dispatch(tr.scrollIntoView());
      }),
  );
};

export const toggleQuote = (state, dispatch) => {
  const quote = ancestor(state, ["blockquote"]);
  if (!quote) return wrapIn(nodes.blockquote)(state, dispatch);
  const range = new NodeRange(state.doc.resolve(quote.start), state.doc.resolve(quote.end), quote.d);
  const target = liftTarget(range);
  if (target == null) return false;
  if (dispatch) dispatch(state.tr.lift(range, target));
  return true;
};

// Turn the selected blocks into one code block, or a code block back into text.
export const toggleCodeBlock = (state, dispatch) => {
  const { $from, $to } = state.selection;
  if ($from.parent.type === nodes.code_block) return setBlockType(nodes.paragraph)(state, dispatch);
  const range = $from.blockRange($to);
  if (!range || isInTable(state)) return false;
  const content = state.doc.textBetween(range.start, range.end, "\n");
  if (dispatch) {
    const tr = state.tr.replaceRangeWith(range.start, range.end, nodes.code_block.create(null, content ? schema.text(content) : null));
    tr.setSelection(TextSelection.near(tr.doc.resolve(range.start + 1 + content.length), -1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

// Insert a block after the current one (replacing an empty paragraph),
// keeping a paragraph after it to type into. inside: put the cursor in it.
export const insertBlock = (block, inside) => (state, dispatch) => {
  if (!dispatch) return true;
  const $from = state.selection.$from;
  const tr = state.tr;
  const table = ancestor(state, ["table"]);
  const inFront = $from.parent.type === nodes.frontmatter;
  let pos;
  if ($from.parent.type === nodes.paragraph && !$from.parent.content.size && !table) {
    pos = $from.before();
    tr.replaceWith(pos, $from.after(), block);
  } else {
    pos = table ? table.pos + table.node.nodeSize : $from.depth ? $from.after(inFront ? 1 : $from.depth) : state.selection.to;
    tr.insert(pos, block);
  }
  const after = pos + block.nodeSize;
  const $after = tr.doc.resolve(after);
  if (!$after.nodeAfter || !$after.nodeAfter.isTextblock) tr.insert(after, nodes.paragraph.create());
  tr.setSelection(TextSelection.near(tr.doc.resolve(inside ? pos + 1 : after + 1), 1));
  dispatch(tr.scrollIntoView());
  return true;
};

export const makeTable = (rows, cols) =>
  nodes.table.create(
    null,
    Array.from({ length: rows }, (_, r) =>
      nodes.table_row.create(
        null,
        Array.from({ length: cols }, () => (r ? nodes.table_cell : nodes.table_header).createAndFill()),
      ),
    ),
  );

// Add a footnote reference at the cursor, with its note at the end.
export const insertFootnote = (state, dispatch) => {
  const used = new Set();
  state.doc.descendants((node) => {
    if (/^footnote/.test(node.type.name)) used.add(node.attrs.label);
  });
  let n = 1;
  while (used.has(String(n))) n++;
  const label = String(n);
  const ref = nodes.footnote_ref.create({ label });
  if (!state.selection.$to.parent.inlineContent || state.selection.$to.parent.type.spec.code) return false;
  if (dispatch) {
    const tr = state.tr.insert(state.selection.to, ref);
    const end = tr.doc.content.size;
    tr.insert(end, nodes.footnote_def.create({ label }, nodes.paragraph.create()));
    tr.setSelection(TextSelection.near(tr.doc.resolve(end + 2), 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

// Remove every mark, then (via view) make the block plain text.
export const clearFormatting = (state, dispatch, view) => {
  const { from, to, empty } = state.selection;
  if (dispatch) {
    const tr = state.tr;
    if (empty) for (const mark of Object.values(marks)) tr.removeStoredMark(mark);
    else clearMarks(tr, from, to);
    dispatch(tr);
    if (view) setBlockType(nodes.paragraph)(view.state, view.dispatch);
  }
  return true;
};

// Deleting a row puts the cursor in the first column, and deleting the last
// column can put it after the table. Keep it where it was, or as near as can be.
const inPlace = (command) => (state, dispatch) => {
  if (!dispatch || !isInTable(state)) return command(state, dispatch);
  const { top, left, tableStart } = selectedRect(state);
  return command(state, (tr) => {
    const map = TableMap.get(tr.doc.nodeAt(tableStart - 1));
    const cell = tableStart + map.map[Math.min(top, map.height - 1) * map.width + Math.min(left, map.width - 1)];
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(cell + 1), 1)));
  });
};

export const tableCommands = {
  addRowAfter,
  addRowBefore,
  addColumnAfter,
  addColumnBefore,
  deleteRow: inPlace(deleteRow),
  deleteColumn: inPlace(deleteColumn),
  deleteTable,
};

export const alignColumn = (align) => (state, dispatch) => {
  if (!isInTable(state)) return false;
  if (dispatch) {
    const rect = selectedRect(state);
    const tr = state.tr;
    for (let col = rect.left; col < rect.right; col++) {
      for (let row = 0; row < rect.map.height; row++) {
        const pos = rect.tableStart + rect.map.map[row * rect.map.width + col];
        const cell = tr.doc.nodeAt(pos);
        if (cell.attrs.align !== align) tr.setNodeMarkup(pos, null, { ...cell.attrs, align });
      }
    }
    dispatch(tr);
  }
  return true;
};

// The link around the cursor or selection: { mark, from, to }.
export const linkAt = (state) => {
  const { $from, empty } = state.selection;
  const parent = $from.parent;
  if (!parent.inlineContent) return null;
  const start = $from.start();
  let found = null;
  let run = null;
  parent.forEach((child, offset) => {
    const mark = marks.link.isInSet(child.marks);
    const from = start + offset;
    const to = from + child.nodeSize;
    if (mark) {
      if (run && run.mark.eq(mark) && run.to === from) run.to = to;
      else run = { mark, from, to };
      if ($from.pos >= run.from && $from.pos <= run.to && (empty || state.selection.to <= run.to)) found = run;
    } else run = null;
  });
  return found;
};

// Link a range to href; with label, replace the range's text too.
export const setLink = (range, href, label) => (state, dispatch) => {
  const tr = state.tr;
  const mark = marks.link.create({ href });
  const { from, to } = range;
  if (label != null && label !== state.doc.textBetween(from, to)) {
    const around =
      state.doc.resolve(from).marksAcross?.(state.doc.resolve(to)) || state.storedMarks || state.doc.resolve(from).marks();
    tr.replaceWith(from, to, schema.text(label, mark.addToSet(around.filter((m) => m.type !== marks.link))));
    tr.setSelection(TextSelection.create(tr.doc, from + label.length));
  } else tr.removeMark(from, to, marks.link).addMark(from, to, mark);
  if (dispatch) dispatch(tr.removeStoredMark(marks.link).scrollIntoView());
  return true;
};

export const removeLink = (range) => (state, dispatch) => {
  if (dispatch) dispatch(state.tr.removeMark(range.from, range.to, marks.link));
  return true;
};

// Insert an image, or update the selected one.
export const setImage = (attrs) => (state, dispatch) => {
  const image = nodes.image.create(attrs);
  if (state.selection instanceof NodeSelection && state.selection.node.type === nodes.image) {
    if (dispatch) dispatch(state.tr.setNodeMarkup(state.selection.from, null, attrs));
    return true;
  }
  if (!state.selection.$from.parent.inlineContent || state.selection.$from.parent.type.spec.code)
    return insertBlock(nodes.paragraph.create(null, image))(state, dispatch);
  if (dispatch) dispatch(state.tr.replaceSelectionWith(image, false).scrollIntoView());
  return true;
};

export const hardBreak = (state, dispatch) => {
  if (!state.selection.$from.parent.inlineContent || state.selection.$from.parent.type.spec.code) return false;
  if (dispatch) dispatch(state.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView());
  return true;
};

// Return in a table moves down a row, adding one at the bottom.
export const tableEnter = (state, dispatch, view) => {
  if (!isInTable(state)) return false;
  if (dispatch) {
    const rect = selectedRect(state);
    const row = rect.bottom;
    if (row >= rect.map.height) addRowAfter(state, dispatch);
    const next = view.state;
    const map = selectedRect(next);
    const pos = map.tableStart + map.map.map[row * map.map.width + map.left];
    view.dispatch(next.tr.setSelection(TextSelection.near(next.doc.resolve(pos + 1), 1)).scrollIntoView());
  }
  return true;
};

// Tab in a table moves to the next cell, adding a row after the last.
export const tableTab = (state, dispatch, view) => {
  if (!isInTable(state)) return false;
  if (!goToNextCell(1)(state, dispatch) && dispatch) {
    addRowAfter(state, dispatch);
    goToNextCell(1)(view.state, view.dispatch);
  }
  return true;
};

export const codeTab = (state, dispatch) => {
  if (!state.selection.$from.parent.type.spec.code) return false;
  if (dispatch) dispatch(state.tr.insertText("  ").scrollIntoView());
  return true;
};

// Split a list item; a new task item starts unticked.
export const listEnter = (state, dispatch) => {
  const item = ancestor(state, ["list_item"]);
  return splitItem(
    state,
    dispatch &&
      ((tr) => {
        if (item && item.node.attrs.checked != null) {
          const $from = tr.selection.$from;
          for (let d = $from.depth; d > 0; d--) {
            if ($from.node(d).type === nodes.list_item) {
              if ($from.node(d).attrs.checked !== false && !$from.node(d).textContent)
                tr.setNodeMarkup($from.before(d), null, { checked: false });
              break;
            }
          }
        }
        dispatch(tr);
      }),
  );
};

export { isInTable, goToNextCell, selectedRect };

// Down arrow in code with nowhere below to go: a paragraph after it, as Shift-Return makes.
export function leaveCodeAtEnd(state, dispatch, view) {
  const { $head, empty } = state.selection;
  if (!empty || !$head.parent.type.spec.code || (view && !view.endOfTextblock("down"))) return false;
  if (Selection.findFrom(state.doc.resolve($head.after()), 1, true)) return false;
  return exitCode(state, dispatch);
}

// Backspace at the start of a line just after a list or a quote: it joins the end of the last item, not a new one.
export function joinAfterList(state, dispatch) {
  const { $cursor } = state.selection;
  if (!$cursor || $cursor.parentOffset || $cursor.parent.type !== nodes.paragraph) return false;
  const index = $cursor.index($cursor.depth - 1);
  const before = index ? $cursor.node(-1).child(index - 1) : null;
  if (!before || !/^(bullet_list|ordered_list|blockquote)$/.test(before.type.name)) return false;
  const end = Selection.near(state.doc.resolve($cursor.before()), -1);
  // Only text joins text: an item that ends in code keeps the usual Backspace.
  if (!end.empty || end.$head.parent.type !== nodes.paragraph) return false;
  if (dispatch) {
    const tr = state.tr.delete($cursor.before(), $cursor.after()).insert(end.head, $cursor.parent.content);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, end.head)).scrollIntoView());
  }
  return true;
}
