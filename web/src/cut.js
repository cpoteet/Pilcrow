import { Plugin, TextSelection } from "prosemirror-state";

// Cutting a whole list or quote leaves an empty one in its place, so pasting it back restores it.
export const cutLeavesLine = new Plugin({
  appendTransaction(transactions, old, state) {
    if (!transactions.some((tr) => tr.getMeta("uiEvent") === "cut")) return null;
    const { $from, $to } = old.selection;
    if ($from.sameParent($to) || !state.selection.empty || !state.selection.$from.parent.content.size) return null;
    const shared = $from.sharedDepth($to.pos);
    let depth = 0;
    for (let d = 1; d <= shared && !depth; d++)
      if ($from.pos - $from.start(d) === $from.depth - d && $to.end(d) - $to.pos === $to.depth - d) depth = d;
    if (!depth) return null;
    const pos = transactions.reduce((p, tr) => tr.mapping.map(p, -1), $from.before(depth));
    const $pos = state.doc.resolve(pos);
    const container = $from.node(depth);
    const empty = container.type.createAndFill(container.attrs);
    if (!empty || !$pos.parent.canReplaceWith($pos.index(), $pos.index(), container.type)) return null;
    const tr = state.tr.insert(pos, empty);
    return tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
  },
});
