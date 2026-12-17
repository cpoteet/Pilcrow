// Typing "/" on the canvas opens a menu of blocks at the cursor. What follows
// narrows it down. Until something is chosen the slash is ordinary text.
import { Plugin, PluginKey, Selection } from "prosemirror-state";
import { closeHistory } from "prosemirror-history";
import { isInTable } from "prosemirror-tables";
import { h } from "./dom.js";
import { marks } from "./schema.js";

const key = new PluginKey("slash");

// How well an item fits what was typed: lower is better, null is not at all.
function fit(item, typed) {
  if (!typed) return 0;
  const label = item.label.toLowerCase();
  if (item.aliases.includes(typed)) return 0;
  if (label.startsWith(typed)) return 1;
  if (item.aliases.some((alias) => alias.startsWith(typed))) return 2;
  if (label.includes(typed)) return 3;
  // The letters in order, as in "nl" for "Numbered list".
  let at = -1;
  for (const c of typed) if ((at = label.indexOf(c, at + 1)) < 0) return null;
  return 4;
}

export const matching = (items, typed) =>
  items
    .map((item, i) => ({ item, i, score: fit(item, typed.trim().toLowerCase()) }))
    .filter((x) => x.score != null)
    .sort((a, b) => a.score - b.score || a.i - b.i)
    .map((x) => x.item);

// May a slash typed here open the menu?
function opens(state) {
  const { $from, empty } = state.selection;
  const parent = $from.parent;
  if (!empty || !parent.inlineContent || parent.type.spec.code || isInTable(state)) return false;
  if (marks.code.isInSet(state.storedMarks || $from.marks())) return false;
  if (!$from.parentOffset) return !parent.content.size;
  const before = $from.nodeBefore;
  return before.isText ? /\s$/.test(before.text) : /^(hard|soft)_break$/.test(before.type.name);
}

// items: { name, label, icon, hint, aliases }. run(name) carries one out once
// the typed text is gone. place(box, rect) puts the menu by the cursor.
export function createSlash({ items, command, run, place }) {
  let view;
  let box = null;
  let list = [];
  let index = 0;
  let typed = null;

  const active = () => view && key.getState(view.state);
  const close = () => active() && view.dispatch(view.state.tr.setMeta(key, { close: true }));

  function highlight(i, scroll = true) {
    index = i;
    [...box.firstChild.children].forEach((b, k) => b.setAttribute("aria-selected", k === i));
    if (scroll) box.firstChild.children[i]?.scrollIntoView({ block: "nearest" });
  }

  function choose(item) {
    const { from, to } = active();
    const tr = closeHistory(view.state.tr.delete(from, to)).setMeta(key, { close: true });
    const change = command(item.name);
    if (change) {
      // Take the text away and make the block in one step, so that one Undo
      // brings the text back.
      const after = { state: view.state.apply(tr) };
      const add = (next) => {
        after.state = after.state.apply(next);
        next.steps.forEach((step) => tr.step(step));
        tr.setSelection(Selection.fromJSON(tr.doc, next.selection.toJSON()));
        if (next.storedMarksSet) tr.setStoredMarks(next.storedMarks);
      };
      change(after.state, add, after);
    }
    view.dispatch(tr.scrollIntoView());
    view.focus();
    if (!change) run(item.name);
  }

  function paint() {
    const now = active();
    if (!now) {
      box?.remove();
      box = typed = null;
      return;
    }
    const text = view.state.doc.textBetween(now.from + 1, now.to);
    if (text !== typed) {
      typed = text;
      list = matching(items, text);
      box ||= document.body.appendChild(h("div", { className: "menu pop slash" }, h("div")));
      box.firstChild.setAttribute("role", "listbox");
      box.firstChild.replaceChildren(
        ...list.map((item, i) => {
          const b = h(
            "button",
            {
              type: "button",
              tabIndex: -1,
              // The cursor stays in the document.
              onmousedown: (e) => e.preventDefault(),
              onmousemove: () => i !== index && highlight(i, false),
              onclick: () => choose(item),
            },
            h("i", { html: item.icon }),
            item.label,
            h("span", { textContent: item.hint }),
          );
          b.setAttribute("role", "option");
          return b;
        }),
        ...(list.length ? [] : [h("p", { textContent: "Nothing by that name" })]),
      );
      highlight(0);
    }
    const a = view.coordsAtPos(now.from);
    const b = view.coordsAtPos(now.from + 1);
    place(box, { left: a.left, right: Math.max(a.left, b.left), top: a.top, bottom: a.bottom });
  }

  const plugin = new Plugin({
    key,
    state: {
      init: () => null,
      apply(tr, was, _old, state) {
        const meta = tr.getMeta(key);
        if (meta) return meta.close ? null : meta;
        if (!was) return null;
        // What was typed, and only that: text that was already there is not part
        // of it, and going past the end closes the menu.
        const from = tr.mapping.map(was.from, -1);
        const to = tr.mapping.map(was.to, 1);
        const { $head, empty } = state.selection;
        if (!empty || $head.pos <= from || $head.pos > to || from < $head.start() || to > $head.end()) return null;
        const text = state.doc.textBetween(from, to, "\n", "\n");
        // "A / B" is a sentence.
        if (!/^\/(?!\s)[^\n]*$/.test(text)) return null;
        return /\s/.test(text) && !matching(items, text.slice(1)).length ? null : { from, to };
      },
    },
    props: {
      handleTextInput(v, from, to, text) {
        if (text !== "/" || from !== to || !opens(v.state)) return false;
        v.dispatch(v.state.tr.insertText("/", from).setMeta(key, { from, to: from + 1 }).scrollIntoView());
        return true;
      },
      handleKeyDown(_v, e) {
        if (!active() || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return false;
        if (e.key === "Escape") return close(), true;
        if (!list.length) return false;
        if (e.key === "ArrowDown") return highlight((index + 1) % list.length), true;
        if (e.key === "ArrowUp") return highlight((index + list.length - 1) % list.length), true;
        if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) return choose(list[index]), true;
        return false;
      },
      handleDOMEvents: {
        // Off to a field or a button, but not to another app.
        blur: () => void setTimeout(() => document.activeElement !== view.dom && close()),
      },
    },
    view(v) {
      view = v;
      return { update: paint, destroy: () => box?.remove() };
    },
  });

  return { plugin, isOpen: () => !!active(), close, place: () => active() && paint() };
}
