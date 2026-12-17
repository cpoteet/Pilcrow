// The find and replace bar under the toolbar. One bar searches both sides:
// the canvas with prosemirror-search, the Markdown with CodeMirror's search,
// whose own panel stays hidden and only turns its highlighting on.
import { TextSelection } from "prosemirror-state";
import { SearchQuery, setSearchState, findNext, findPrev, replaceNext, replaceAll } from "prosemirror-search";
import {
  SearchQuery as SourceQuery,
  search,
  setSearchQuery,
  searchPanelOpen,
  openSearchPanel,
  closeSearchPanel,
  findNext as sourceNext,
  findPrevious as sourcePrev,
  replaceNext as sourceReplace,
  replaceAll as sourceReplaceAll,
} from "@codemirror/search";
import { h } from "./dom.js";
import { icons } from "./icons.js";

// For the Markdown view's extensions.
export const sourceSearch = search({ top: true, createPanel: () => ({ dom: h("div", { hidden: true }) }) });

const MOST = 2000; // matches counted before giving up

// canvas, source: the two editors. inSource(): which one is being searched.
// shows(side): whether "canvas" or "markdown" is on screen.
// onMove(): a match was brought into view. onClose(): the bar went away.
export function createFind(mount, { canvas, source, inSource, shows, onMove, onClose }) {
  const field = (label) => h("input", { placeholder: label, ariaLabel: label, spellcheck: false, autocomplete: "off" });
  const button = (props, ...children) => h("button", { type: "button", ...props }, ...children);
  const query = field("Find");
  const replacement = field("Replace with");
  const count = h("span", { id: "matches", role: "status" });
  const matchCase = button({ className: "sq", textContent: "Aa", title: "Match capitals", aria: { label: "Match capitals", pressed: false } });
  const view = canvas.view;
  let timer = 0;

  const caseSensitive = () => matchCase.getAttribute("aria-pressed") === "true";
  const spec = () => ({ search: query.value, replace: replacement.value, caseSensitive: caseSensitive(), literal: true });
  const isOpen = () => !mount.hidden;

  // Give the editors on screen the query, or clear it when the bar is closed.
  // Marking every match in one that is hidden would only be slow.
  function apply(on = isOpen()) {
    view.dispatch(setSearchState(view.state.tr, new SearchQuery(on && shows("canvas") ? spec() : { search: "" })));
    if (on && shows("markdown")) {
      if (!searchPanelOpen(source.state)) openSearchPanel(source);
      source.dispatch({ effects: setSearchQuery.of(new SourceQuery(spec())) });
    } else if (searchPanelOpen(source.state)) closeSearchPanel(source);
    recount();
  }

  function recount() {
    timer = 0;
    let total = 0;
    let at = 0;
    const add = (match, selected) => {
      total++;
      if (match.from === selected.from && match.to === selected.to) at = total;
    };
    if (query.value && inSource()) {
      const cursor = new SourceQuery(spec()).getCursor(source.state);
      for (let next = cursor.next(); !next.done && total < MOST; next = cursor.next()) add(next.value, source.state.selection.main);
    } else if (query.value) {
      const q = new SearchQuery(spec());
      for (let from = 0, match; total < MOST && (match = q.findNext(view.state, from)); from = match.to) add(match, view.state.selection);
    }
    count.textContent = !query.value ? "" : !total ? "No matches" : (at ? `${at} of ` : "") + total + (total === MOST ? "+" : "") + (at ? "" : " found");
    count.classList.toggle("none", !!query.value && !total);
    for (const b of [prev, next, replace, all]) b.disabled = !total;
  }

  const run = (onCanvas, onSource) => {
    if (!query.value) return;
    if (inSource()) onSource(source);
    else {
      onCanvas(view.state, view.dispatch);
      const desk = view.dom.closest("#desk").getBoundingClientRect();
      const match = view.dom.querySelector(".ProseMirror-active-search-match");
      const at = match?.getBoundingClientRect();
      const hidden = at && (at.top < desk.top + 40 || at.bottom > desk.bottom - 40 || at.left < desk.left || at.right > desk.right);
      if (hidden) match.scrollIntoView({ block: "center" });
    }
    onMove();
    recount();
  };
  const goNext = () => run(findNext, sourceNext);
  const goPrev = () => run(findPrev, sourcePrev);

  // From the menu bar, where the last search carries on with the bar closed.
  const step = (go) => () => {
    if (!query.value) return open();
    if (isOpen()) return go();
    apply(true);
    go();
    apply(false);
  };

  // As you type, stay on the match you're at while it still fits.
  function typed() {
    apply();
    if (inSource()) source.dispatch({ selection: { anchor: source.state.selection.main.from } });
    else {
      const { state } = view;
      view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(state.selection.from))));
    }
    goNext();
  }

  function close() {
    mount.hidden = true;
    apply();
    onClose();
  }

  const prev = button({ className: "sq", html: icons["chevron-left"], title: "Previous match  \u21E7\u2318G", aria: { label: "Previous match" }, onclick: goPrev });
  const next = button({ className: "sq", html: icons["chevron-right"], title: "Next match  \u2318G", aria: { label: "Next match" }, onclick: goNext });
  const replace = button({ textContent: "Replace", onclick: () => run(replaceNext, sourceReplace) });
  const all = button({ textContent: "All", title: "Replace all", aria: { label: "Replace all" }, onclick: () => run(replaceAll, sourceReplaceAll) });
  const shut = button({ className: "sq", html: icons.x, title: "Close", aria: { label: "Close" }, onclick: close });

  function open() {
    const selection = inSource()
      ? source.state.sliceDoc(source.state.selection.main.from, source.state.selection.main.to)
      : view.state.doc.textBetween(view.state.selection.from, view.state.selection.to, "\n");
    mount.hidden = false;
    if (selection && selection.length < 80 && !selection.includes("\n")) query.value = selection;
    apply();
    query.focus();
    query.select();
  }

  query.oninput = typed;
  replacement.oninput = () => apply();
  matchCase.onclick = () => {
    matchCase.setAttribute("aria-pressed", !caseSensitive());
    typed();
  };
  query.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      (e.shiftKey ? goPrev : goNext)();
    }
  };
  replacement.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      replace.click();
    }
  };
  // Clicking a button leaves the cursor in the field.
  mount.onmousedown = (e) => {
    if (e.target.closest("button")) e.preventDefault();
  };
  mount.append(query, count, prev, next, matchCase, h("i"), replacement, replace, all, shut);

  return {
    isOpen,
    next: step(goNext),
    prev: step(goPrev),
    close,
    // Another document, or another view.
    refresh: () => apply(),
    // The text or the selection changed.
    changed() {
      if (isOpen() && !timer) timer = setTimeout(recount, 60);
    },
    open,
  };
}
