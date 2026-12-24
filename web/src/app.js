// Pilcrow: the window's page. Tabs, toolbar, views, outline, find, files.
import { TextSelection, Selection, NodeSelection } from "prosemirror-state";
import { undo, redo, undoDepth, redoDepth } from "prosemirror-history";
import { isInTable } from "prosemirror-tables";

import { schema, nodes, safeHref } from "./schema.js";
import { parseMarkdown, findStarts, serializeDoc } from "./markdown.js";
import { parseMdast } from "./mdast.js";
import { sourceOffset, canvasSelection } from "./cursor.js";
import { LANGUAGES } from "./languages.js";
import { isLong, parseInBackground, checkInBackground } from "./background.js";
import { findProblems } from "./problems.js";
import { createEditor } from "./editor.js";
import {
  ancestor,
  setBlock,
  toggle,
  toggleHeading,
  listKind,
  toggleList,
  liftItem,
  sinkItem,
  toggleQuote,
  toggleCodeBlock,
  insertBlock,
  makeTable,
  insertFootnote,
  clearFormatting,
  tableCommands,
  alignColumn,
  linkAt,
  setLink,
  removeLink,
  setImage,
} from "./commands.js";
import { clearSource, wrapSelection, setLinePrefix, insertBlockText, insertDivider, markdownTable, insertFootnoteText, imageMarkdown } from "./source-commands.js";
import { countWords, countAll } from "./counts.js";
import { noteKey } from "./footnotes.js";
import { createZoom, clampZoom } from "./zoom.js";
import { icons } from "./icons.js";
import { $, h } from "./dom.js";
import { isNative, storage, home, fs, dialogs, copyText, copyRich, showSpelling, openURL, fileURL, call } from "./native.js";
import { dirname, basename, tilde, stripExt, errText, errCode, samePath, renamed } from "./paths.js";
import { decode, encode } from "./encoding.js";
import { createFiles } from "./files.js";
import { createSlash } from "./slash.js";
import { createFind } from "./find.js";
import { createReference } from "./reference.js";
import { dragTabs, tabDragging } from "./tab-drag.js";
import { safeLink, toPage, toRichText } from "./export.js";
import SAMPLE from "./sample.md";

// ---------------------------------------------------------------- helpers

const LANGUAGE_LIST = LANGUAGES.map(([id, name, also]) => ({ name, spellings: [name.toLowerCase(), id, ...also] })).sort((x, y) =>
  x.name.localeCompare(y.name),
);

// In the order the menu bar has them.
const MODIFIERS = ["Ctrl", "Alt", "Shift", "Mod"];
const keyLabel = (keys) =>
  keys
    .split("-")
    .sort((a, b) => ((MODIFIERS.indexOf(a) + 1 || 9) - (MODIFIERS.indexOf(b) + 1 || 9)))
    .map((k) => ({ Mod: "\u2318", Ctrl: "\u2303", Shift: "\u21E7", Alt: "\u2325", Enter: "\u21A9" })[k] || (k.length > 1 ? k : k.toUpperCase()))
    .join("");

// ---------------------------------------------------------------- state

const FONTS = { sans: ["Sans", "var(--ui)"], serif: ["Serif", "var(--serif)"], mono: ["Mono", "var(--mono)"] };
const WIDTHS = { narrow: "Narrow", medium: "Medium", wide: "Wide" };

// side: which of the sidebar's tabs shows, "files" or "outline".
const prefs = { view: "canvas", sidebar: innerWidth > 700, side: "outline", linked: true, size: 17, zoom: 1, font: "sans", width: "medium" };
{
  // The sidebar used to be the outline alone.
  const { outline, ...saved } = storage.get("prefs", {});
  Object.assign(prefs, outline == null ? {} : { sidebar: outline }, saved);
}
if (!FONTS[prefs.font]) prefs.font = "sans";
if (!WIDTHS[prefs.width]) prefs.width = "medium";
const savePrefs = () => storage.set("prefs", prefs);

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// A tab. text is the Markdown now, saved what is on disk, and fmt how it is
// written there (see encoding.js). gen is the parse
// that serializeDoc reuses. pm/cms hold the editors' states while the tab is
// in the background; place is what was at the top of the canvas, left how far
// it was scrolled sideways at which zoom, and ctop the other side's position. sel is the selection on
// each side when it was last backed up. opened is the text it was opened with,
// until the Markdown view has it.
const makeTab = (text = "", props = {}) => ({
  id: newId(),
  text,
  saved: text,
  name: "Untitled",
  path: null,
  fmt: {},
  mtime: 0,
  gen: null,
  sample: false,
  broken: false,
  cmStale: false,
  pm: null,
  cms: null,
  opened: text,
  left: 0,
  ctop: 0,
  place: null,
  zoom: 1,
  sel: null,
  ...props,
});

const tabs = [];
let cur = makeTab();
const isDirty = (tab = cur) => tab.text !== tab.saved;
// A tab that can be replaced rather than kept beside a new one.
const isDisposable = (tab) => (tab.sample && !isDirty(tab)) || (!tab.path && !tab.text.trim());

let canvas; // the ProseMirror editor
let source = null; // the CodeMirror view, once there is one: see loadSource
let focusSide = "canvas"; // which side of the split you last typed in
let canvasTimer = 0; // canvas edits waiting to become Markdown
let sourceTimer = 0; // Markdown edits waiting to reach the canvas
let backupTimer = 0;
let files; // the sidebar's Files tab
let find; // the find and replace bar
let slash; // the menu that "/" opens on the canvas
let zoom; // pinching the canvas
let dialogOpen = false;
const sourceActive = () => prefs.view === "markdown" || (prefs.view === "split" && focusSide === "source");

// ---------------------------------------------------------------- canvas <-> Markdown

function scheduleCanvasToText() {
  clearTimeout(canvasTimer);
  canvasTimer = setTimeout(canvasToText, 40);
}

function canvasToText() {
  if (!canvasTimer) return;
  clearTimeout(canvasTimer);
  canvasTimer = 0;
  if (cur.broken) return;
  try {
    cur.text = serializeDoc(canvas.view.state.doc, cur.gen);
  } catch (e) {
    logError("Writing", cur.name, e);
    return toast(
      "Your last change couldn\u2019t be turned into Markdown, so it isn\u2019t saved. Undo it and carry on.",
      ...DISMISS,
    );
  }
  cur.cmStale = true;
  if (prefs.view !== "canvas") syncSource();
  afterTextChange();
  followCursor();
  scheduleCheck();
}

// Bring the Markdown view up to date.
function syncSource() {
  if (!source || !cur.cmStale) return;
  cur.cmStale = false;
  cm.syncText(source, cur.text);
}

function onSourceChange() {
  cur.text = source.state.doc.toString();
  clearTimeout(sourceTimer);
  const timer = (sourceTimer = setTimeout(async () => {
    const tree = await parseInBackground(cur.text, "edit");
    // Unless there was another edit, or something couldn't wait for this one.
    if (sourceTimer === timer) sourceToCanvas(tree);
  }, 140));
  afterTextChange();
}

function sourceToCanvas(tree) {
  if (!sourceTimer) return;
  clearTimeout(sourceTimer);
  sourceTimer = 0;
  try {
    const parsed = parseMarkdown(cur.text, tree);
    starts = { tab: cur, text: cur.text, ...parsed.starts };
    setProblems(cur, cur.text, findProblems(parsed.tree, cur.text));
    if (cur.broken) canvas.load(parsed.doc, cur.text);
    else canvas.replace(parsed.doc, source.state.doc);
    cur.gen = parsed.gen;
    cur.broken = false;
    followCursor();
  } catch (e) {
    showBroken(e);
  }
}

// The canvas can't show this text: fall back to the Markdown view.
function showBroken(e) {
  logError("Showing", cur.name, e);
  cur.broken = true;
  setProblems(cur, cur.text, []);
  const empty = parseMarkdown("");
  cur.gen = empty.gen;
  canvas.load(empty.doc);
  clearTimeout(canvasTimer);
  canvasTimer = 0;
  loadSource().then(() => {
    if (!source || !cur.broken || prefs.view === "markdown") return;
    prefs.view = "markdown";
    focusSide = scrollLead = "source";
    const typing = canvas.view.hasFocus() || document.activeElement === document.body;
    if (booted) applyPrefs();
    find.refresh();
    if (typing) source.focus();
  });
  toast(
    "The canvas can\u2019t show this document, so here is its Markdown. You can still edit and save it.",
    ...DISMISS,
  );
}

function loadCanvas(text, tree) {
  cur.broken = false;
  try {
    const parsed = parseMarkdown(text, tree);
    cur.gen = parsed.gen;
    starts = { tab: cur, text: cur.text, ...parsed.starts };
    setProblems(cur, text, findProblems(parsed.tree, text));
    canvas.load(parsed.doc, text);
  } catch (e) {
    showBroken(e);
  }
}

let booted = false;
// Settle any pending edits in either direction.
const flushEdits = () => {
  sourceToCanvas();
  canvasToText();
};

// ---------------------------------------------------------------- tabs and backups

// Every tab is backed up as you type, so nothing is lost on quit.
function backup(tab = cur) {
  if (tab === cur) {
    clearTimeout(backupTimer);
    backupTimer = 0;
  }
  const { text, saved, name, path, fmt, mtime, sample } = tab;
  const pm = tab === cur ? canvas.view.state : tab.pm;
  const cms = tab === cur ? source?.state : tab.cms;
  if (pm) {
    const ends = ({ anchor, head }) => [anchor, head];
    tab.sel = { canvas: ends(pm.selection), source: cms ? ends(cms.selection.main) : tab.sel?.source || [0, 0] };
  }
  storage.set("tab." + tab.id, { text, saved: saved === text ? null : saved, name, path, fmt, mtime, sample, afresh: sample || undefined, sel: tab.sel });
}

const saveTabList = () => storage.set("tabs", { ids: tabs.map((t) => t.id), active: cur.id });

function afterTextChange() {
  paintState();
  paintWords();
  if (!backupTimer) backupTimer = setTimeout(backup, 400);
}

function paintState() {
  paintTabs();
  const dirty = isDirty();
  const title = $("#title");
  if (!titleTab) title.value = cur.name;
  title.title = cur.path ? tilde(cur.path) : "Name used when you save";
  const state = $("#state");
  // "Saved" is only true until the next edit.
  const now = saveStatus?.tab === cur && (saveStatus.text !== "Saved" || !dirty) && saveStatus.text;
  state.className = now ? "now" : dirty || cur.gone ? "dirty" : "";
  state.textContent =
    now || (cur.sample ? (dirty ? "Changes to the tour aren\u2019t kept" : "Sample document") : cur.gone ? "Moved or deleted" : cur.path ? (dirty ? "Edited" : "Saved") : dirty ? "Not saved yet" : "");
  call("documentState", { name: cur.name, path: cur.path, edited: tabs.some((t) => isDirty(t) && !t.sample) }).catch(() => {});
  files?.mark();
  paintProblems();
}

// What the top bar says while a tab is being saved, and just after.
let saveStatus = null;
let saveStatusTimer;

function showSaveStatus(tab, text, lasts) {
  clearTimeout(saveStatusTimer);
  saveStatus = text && { tab, text };
  if (lasts) saveStatusTimer = setTimeout(() => showSaveStatus(null), lasts);
  paintState();
}

// When and where the current document was last saved.
function savedWhere() {
  if (!cur.path) return "Not saved to a file yet";
  const when = new Date(cur.mtime);
  const time = when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const day = when.toDateString() === new Date().toDateString() ? "" : when.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) + " ";
  return `${isDirty() ? "Last saved" : "Saved"} ${day}at ${time} to ${tilde(dirname(cur.path))}`;
}

// Put new text in the current tab, as if just opened.
// The tour shown on the very first launch. A file opened then, from Finder
// say, goes beside it rather than in its place, or the tour would never be seen.
let firstTour = null;

function resetTab(text, { tree, ...props } = {}) {
  if (cur === firstTour) firstTour = null;
  closeMenu();
  clearTimeout(canvasTimer);
  clearTimeout(sourceTimer);
  canvasTimer = sourceTimer = 0;
  Object.assign(
    cur,
    { text, saved: text, opened: text, cms: null, name: "Untitled", path: null, fmt: {}, mtime: 0, sample: false, cmStale: false, left: 0, place: null, ctop: 0, sel: null, gone: false, problemsDismissed: null },
    props,
  );
  imageCache.clear();
  forgetPlaces();
  loadCanvas(text, tree);
  showSource();
  $("#desk").scrollTo(0, 0);
  paintState();
  paintWords();
  refreshFind();
  backup();
  saveTabList();
}

// Open text in a new tab after the current one (or in the current one, if
// it's empty or the untouched sample).
function openInTab(text, props) {
  commitTitle();
  // Before the tab is put away, so it doesn't keep the popover's mark.
  closeMenu();
  if (isDisposable(cur) && !(cur === firstTour && cur.sample && props?.path)) return resetTab(text, props);
  stashTab();
  const tab = makeTab();
  tabs.splice(tabs.indexOf(cur) + 1, 0, tab);
  cur = tab;
  resetTab(text, props);
}

function stashTab() {
  flushEdits();
  if (backupTimer) backup();
  Object.assign(cur, {
    pm: canvas.view.state,
    cms: source?.state || null,
    left: $("#desk").scrollLeft,
    place: zoom.place(),
    zoom: prefs.zoom,
    ctop: source?.scrollDOM.scrollTop || 0,
  });
}

function switchTab(tab, skipStash) {
  if (tab === cur) return;
  commitTitle();
  closeMenu();
  if (!skipStash) stashTab();
  cur = tab;
  forgetPlaces();
  if (tab.pm && !tab.broken) {
    canvas.show(tab.pm);
  } else {
    tab.opened = tab.text;
    tab.cms = null;
    loadCanvas(tab.text);
    if (tab.sel) restoreSelection(tab.sel);
  }
  showSource();
  tab.pm = tab.cms = null;
  if (prefs.view !== "canvas") syncSource();
  const scroll = () => {
    zoom.scrollTo(tab.place);
    $("#desk").scrollLeft = (tab.left * prefs.zoom) / tab.zoom;
  };
  scroll();
  requestAnimationFrame(() => {
    if (cur === tab) {
      if (source) source.scrollDOM.scrollTop = tab.ctop;
      scroll();
    }
  });
  paintState();
  paintWords();
  paintToolbar();
  saveTabList();
  refreshFind();
  checkDisk();
}

// Put the cursor back where it was when the tab was backed up, as near as the
// text allows.
function restoreSelection(sel) {
  const within = (n, max) => Math.max(0, Math.min(max, +n || 0));
  const { state } = canvas.view;
  const [a, b] = sel.canvas.map((n) => state.doc.resolve(within(n, state.doc.content.size)));
  canvas.view.dispatch(state.tr.setSelection(TextSelection.between(a, b)));
}

const refreshFind = () => find.refresh();

const cycleTab = (step) => {
  if (tabs.length > 1) {
    switchTab(tabs[(tabs.indexOf(cur) + step + tabs.length) % tabs.length]);
    focusEditor();
  }
};

// The side last typed in, in Split view.
const focusEditor = () => ((sourceActive() && source) || canvas.view).focus();

async function closeTab(tab = cur) {
  if (dialogOpen) return;
  commitTitle();
  await renaming;
  if (tab === cur) flushEdits();
  if (isDirty(tab) && !tab.sample) {
    switchTab(tab);
    if (!(await confirmDiscard())) return;
  }
  const i = tabs.indexOf(tab);
  if (i < 0) return;
  if (tabs.length === 1) {
    resetTab("");
    return focusEditor();
  }
  if (tab === cur) {
    clearTimeout(canvasTimer);
    clearTimeout(sourceTimer);
    clearTimeout(backupTimer);
    canvasTimer = sourceTimer = backupTimer = 0;
  }
  tabs.splice(i, 1);
  if (tab === firstTour) firstTour = null;
  storage.drop("tab." + tab.id);
  if (tab === cur) {
    switchTab(tabs[Math.min(i, tabs.length - 1)], true);
    focusEditor();
  } else saveTabList();
  paintState();
}

let paintedTabs = "";

function paintTabs() {
  const names = tabs.map((t) => t.name);
  // Two tabs with the same name show their folder too.
  const label = (t) =>
    names.filter((n) => n === t.name).length > 1 && t.path ? `${t.name} (${basename(dirname(t.path)) || "/"})` : t.name;
  const key = JSON.stringify(tabs.map((t) => [t.id, label(t), isDirty(t) && !t.sample, t === cur]));
  if (key === paintedTabs || tabDragging()) return;
  paintedTabs = key;
  const bar = $("#tabs");
  bar.hidden = tabs.length < 2;
  if (bar.hidden) return bar.replaceChildren();
  bar.replaceChildren(
    ...tabs.map((t) => {
      const on = t === cur;
      const dirty = isDirty(t) && !t.sample;
      const button = h(
        "button",
        {
          type: "button",
          className: "tab",
          title: t.path ? tilde(t.path) : t.name,
          aria: { selected: on },
          tabIndex: on ? 0 : -1,
          onclick: () => {
            switchTab(t);
            focusEditor();
          },
        },
        dirty ? h("i", { aria: { label: "Unsaved" } }) : null,
        h("span", { textContent: label(t) }),
      );
      button.setAttribute("role", "tab");
      button.onkeydown = (e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (step) {
          e.preventDefault();
          cycleTab(step);
          $("#tabs [aria-selected=true]").focus();
        }
      };
      return h(
        "div",
        {
          className: "tabw" + (on ? " on" : ""),
          data: { id: t.id },
          onauxclick: (e) => {
            if (e.button === 1) {
              e.preventDefault();
              closeTab(t);
            }
          },
        },
        button,
        h("button", { type: "button", className: "x", html: icons.x, aria: { label: `Close ${t.name}` }, onclick: () => closeTab(t) }),
      );
    }),
    h("button", { type: "button", id: "plus", html: icons.plus, aria: { label: "New tab" }, onclick: newTab }),
  );
  bar.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

dragTabs($("#tabs"), (ids) => {
  const byId = new Map(tabs.map((t) => [t.id, t]));
  // A tab opened or closed mid-drag leaves the order as it is.
  if (ids && ids.length === tabs.length && ids.every((id) => byId.has(id))) {
    tabs.splice(0, tabs.length, ...ids.map((id) => byId.get(id)));
    saveTabList();
  }
  paintTabs();
  focusEditor();
});

// ---------------------------------------------------------------- dialogs, toasts, errors

// A modal question. buttons: [value, label, primary?]. Resolves to the value.
function ask(title, paragraphs, buttons, extra) {
  if (dialogOpen) return Promise.resolve(null);
  dialogOpen = true;
  return new Promise((resolve) => {
    const dialog = h(
      "dialog",
      {},
      h("h2", { textContent: title }),
      ...[].concat(paragraphs).map((p) => h("p", { textContent: p })),
      extra,
      h(
        "div",
        { className: "row" },
        ...buttons.map(([value, label, primary]) =>
          h("button", { type: "button", className: "btn" + (primary ? " pri" : ""), textContent: label, onclick: () => dialog.close(value) }),
        ),
      ),
    );
    dialog.onclose = () => {
      dialogOpen = false;
      dialog.remove();
      resolve(dialog.returnValue || null);
    };
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector("input,.pri")?.focus();
  });
}

// For a message that stays until it has been read.
const DISMISS = ["OK", () => {}, true];

let toastTimer;

// A file's name for a message, cut in the middle when it's long.
const shortName = (path) => {
  const name = basename(path);
  return name.length > 36 ? name.slice(0, 22) + "\u2026" + name.slice(-12) : name;
};

// Why a file couldn't be written, for a message. macOS's own words repeat whole
// file names, and call a missing folder by the name of the file.
function whyNot(e, path) {
  const folder = `\u201C${shortName(dirname(path))}\u201D`;
  const code = errCode(e);
  if (fileRefused(e)) return `\u201C${shortName(path)}\u201D is ${/locked/.test(errText(e)) ? "locked" : "read-only"}.`;
  if (/^(ENOENT|ENOTDIR)$/.test(code)) return `the folder ${folder} isn\u2019t there any more.`;
  if (/^(EACCES|EPERM)$/.test(code)) return `you don\u2019t have permission to change files in ${folder}.`;
  if (code === "EROFS") return "that disk can only be read.";
  if (code === "ENOSPC") return "the disk is full.";
  return errText(e).replace(/\u201C([^\u201D]+)\u201D/g, (_, name) => `\u201C${shortName(name)}\u201D`);
}

// The file itself can't be changed, rather than the folder it is in.
const fileRefused = (e) => /^(EACCES|EPERM)$/.test(errCode(e)) && /^the file is (locked|read-only)$/.test(errText(e));

function toast(message, action, onAction, sticky) {
  const el = $("#toast");
  clearTimeout(toastTimer);
  const words = h("span", { textContent: message });
  el.replaceChildren(words);
  if (action)
    el.append(
      h("button", {
        type: "button",
        textContent: action,
        onclick: () => {
          el.hidden = true;
          onAction();
        },
      }),
    );
  el.hidden = false;
  // Wrapped text leaves its box as wide as it may be: draw it in to the lines.
  const lines = document.createRange();
  lines.selectNodeContents(words);
  words.style.width = Math.ceil(lines.getBoundingClientRect().width) + 1 + "px";
  if (!sticky) toastTimer = setTimeout(() => (el.hidden = true), action ? 8000 : 3500);
}

// A newer version, in the status bar until it is dismissed.
function showUpdate([version, page]) {
  if (storage.get("dismissedUpdate", "") === version) return;
  const bar = $("#update");
  const close = h("button", { type: "button", className: "x", html: icons.x, aria: { label: "Dismiss" } });
  close.onclick = () => {
    storage.set("dismissedUpdate", version);
    bar.hidden = true;
  };
  const open = h("button", { type: "button", html: icons["circle-arrow-up"] }, h("span", {}, h("i", {}, "Pilcrow "), `${version} is available`));
  open.onclick = () => openURL(page);
  bar.replaceChildren(open, close);
  bar.hidden = false;
}

// Once a file has been opened or saved, offer to open Markdown files in
// Pilcrow, in the status bar, until the offer is taken or dismissed.
let offered = storage.get("offeredDefault", false);
async function offerDefault() {
  if (offered) return;
  offered = true;
  if (await call("isDefault").catch(() => true)) return;
  const bar = $("#offer");
  const done = () => {
    storage.set("offeredDefault", true);
    bar.hidden = true;
  };
  const close = h("button", { type: "button", className: "x", html: icons.x, aria: { label: "Dismiss" }, onclick: done });
  const take = h("button", { type: "button", html: icons["file-check"] }, h("span", {}, "Make ", h("i", {}, "Pilcrow the "), "default for Markdown"));
  take.onclick = async () => (await makeDefault()) && done();
  bar.replaceChildren(take, close);
  bar.hidden = false;
}

// Markdown that likely isn't meant (problems.js), as found in a tab's text, kept while you type.
const problemsKey = (list) => list.map((p) => p.what + " " + p.why).join("\n");

function setProblems(tab, text, list) {
  tab.problems = { text, list };
  if (tab.problemsDismissed !== problemsKey(list)) tab.problemsDismissed = null;
  if (tab === cur) paintProblems();
}

function scheduleCheck(tab = cur) {
  clearTimeout(tab.checkTimer);
  tab.checkTimer = setTimeout(async () => {
    const { text } = tab;
    const list = await checkInBackground(text, tab.id);
    if (list && tab.text === text && !tab.broken) setProblems(tab, text, list);
  }, 600);
}

const problemText = (p) => `${p.what} at line ${p.line} ${p.why}`;

let paintedProblems = "";
function paintProblems() {
  const list = cur.problems?.list || [];
  const key = problemsKey(list);
  const shown = list.length && cur.problemsDismissed !== key ? list.map(problemText).join("\n") : "";
  if (shown === paintedProblems) return;
  paintedProblems = shown;
  const bar = $("#issues");
  bar.hidden = !shown;
  if (!shown) return;
  const close = h("button", { type: "button", className: "x", html: icons.x, aria: { label: "Dismiss" } });
  close.onclick = () => {
    cur.problemsDismissed = problemsKey(cur.problems?.list || []);
    paintProblems();
  };
  const more = list.length > 1 ? [h("b", { textContent: `+${list.length - 1}` })] : [];
  const open = h("button", { type: "button", html: icons["triangle-alert"], title: list.map(problemText).join("\n") }, h("span", { textContent: problemText(list[0]) }), ...more);
  open.onclick = openProblems;
  bar.replaceChildren(open, close);
}

function openProblems() {
  flushEdits();
  if (cur.problems?.text !== cur.text && !cur.broken) setProblems(cur, cur.text, findProblems(parseMdast(cur.text), cur.text));
  const { list } = cur.problems;
  if (list.length === 1) return goToProblem(list[0]);
  const button = $("#issues").firstChild;
  if (!list.length || !button) return;
  const row = (p) => h("button", { type: "button", onclick: () => goToProblem(p) }, `${p.what} ${p.why}`, h("span", { textContent: `Line ${p.line}` }));
  showMenu(button, ...list.map(row));
  button.setAttribute("aria-expanded", true);
}

function goToProblem({ offset }) {
  closeMenu();
  flushEdits();
  scrollLead = prefs.view === "markdown" ? "source" : "canvas";
  if (prefs.view !== "markdown" && !cur.broken) {
    const sel = canvasSelection(canvas.view.state.doc, cur.gen, cur.text, offset);
    const element = () => {
      const { node } = canvas.view.domAtPos(sel.head);
      return node.nodeType === 1 ? node : node.parentElement;
    };
    if (sel) glideTo(sel.head, element, $("#desk").clientHeight / 3);
  }
  if (prefs.view !== "canvas" && source) {
    syncSource();
    const at = Math.min(offset, source.state.doc.length);
    source.dispatch({ selection: { anchor: at }, effects: linkedActive() ? [] : cm.scrollToDown(at) });
    if (prefs.view === "markdown") source.focus();
  }
}

// Why tabs can't be backed up, for as long as they can't. null when they can.
function showBackupProblem(message) {
  const bar = $("#problem");
  bar.hidden = !message;
  if (!message) return;
  logError("Backing up", "", message);
  const why = { ENOSPC: " because the disk is full", EACCES: " because it isn\u2019t allowed to write to its own folder" }[errCode(message)] || "";
  bar.textContent = `Pilcrow can\u2019t back up your work${why}. Save your documents before you quit.`;
}

const hideToast = () => {
  clearTimeout(toastTimer);
  $("#toast").hidden = true;
};

// What was being done, and to which file if any.
const logError = (doing, name, e) => {
  const line = `${new Date().toLocaleString()}  ${doing}${name && " " + name}: ${String(e?.message || e)}`;
  storage.set("errors", [line, ...storage.get("errors", [])].slice(0, 10));
  call("log", { summary: `${doing}: ${errCode(e) || "error"}`, details: line }).catch(() => {});
};

const copyErrors = () =>
  copyText(storage.get("errors", []).join("\n")).then(
    () => toast("Error details copied"),
    () => {},
  );

async function confirmDiscard() {
  flushEdits();
  const tab = cur;
  if (!isDirty() || (!tab.path && !tab.text.trim())) return true;
  const answer = await ask(`Keep your changes to \u201C${cur.name}\u201D?`, "If you don\u2019t save, they will be lost.", [
    ["drop", "Don\u2019t save"],
    ["cancel", "Cancel"],
    ["save", "Save", true],
  ]);
  if (answer !== "save") return answer === "drop";
  // The menu bar works while the question is up, so another tab may be showing.
  switchTab(tab);
  return save();
}

// ---------------------------------------------------------------- files

const recents = () => storage.get("recents", []);
const addRecent = (path) => {
  storage.set("recents", [path, ...recents().filter((p) => p !== path)].slice(0, 12));
  updateMenu();
  offerDefault();
};

const PERMANENT = /^(ENOENT|EISDIR|ENOTDIR|EFBIG|EINVAL|ELOOP|ENAMETOOLONG)\b/;

// Retry briefly: iCloud and other sync tools can hold a file for a moment.
async function retry(fn, onSlow, delays = [150, 300, 600, 1000, 1500, 2000]) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= delays.length || PERMANENT.test(String(e?.message || e))) throw e;
      if (i === 1) onSlow?.();
      await new Promise((r) => setTimeout(r, delays[i]));
    }
  }
}

const isBinary = (text) => text.includes("\0");

// tree: see parseInBackground. onLong is called when that takes long enough to notice.
async function readFile(path, onSlow, onLong) {
  const file = await readText(path, onSlow);
  if (!isLong(file.text) || isBinary(file.text)) return file;
  if (file.text.length > 300_000) onLong?.();
  return { ...file, tree: await parseInBackground(file.text) };
}

const readText = (path, onSlow) =>
  retry(async () => {
    const info = await fs.stat(path);
    if (info.isDirectory) throw new Error("EISDIR: that is a folder");
    if (info.size > 8e6) throw new Error("EFBIG: files over 8 MB are too big for this editor");
    const { bytes, mtime } = await fs.read(path);
    return { ...decode(bytes), mtime };
  }, onSlow);

const modTime = async (path) => (await fs.stat(path)).mtime;

async function openPath(path) {
  if (path.startsWith("~/") && home) path = home + path.slice(1);
  const showOpen = () => {
    const tab = tabs.find((t) => samePath(t.path, path));
    if (!tab) return false;
    switchTab(tab);
    focusEditor();
    return true;
  };
  if (showOpen()) return true;
  try {
    const say = (what) => () => toast(`${what} \u201C${shortName(path)}\u201D\u2026`, null, null, true);
    const file = await readFile(path, say("Waiting for macOS to hand over"), say("Opening"));
    hideToast();
    // A long file opened twice before it was ready is in a tab by now.
    const again = showOpen();
    if (!again && isBinary(file.text)) {
      toast(`\u201C${shortName(path)}\u201D isn\u2019t a text file.`);
      return false;
    }
    if (!again) {
      flushEdits();
      openInTab(file.text, { path, name: basename(path), fmt: file.fmt, mtime: file.mtime, tree: file.tree });
      focusEditor();
      addRecent(path);
    }
    if (file.encoding === "windows-1252") toast("This file isn\u2019t UTF-8. Check that it looks right before saving, because saving converts it.", ...DISMISS);
    return true;
  } catch (e) {
    hideToast();
    logError("Opening", path, e);
    const code = errCode(e);
    const missing = code === "ENOENT";
    if (missing) {
      storage.set("recents", recents().filter((p) => p !== path));
      updateMenu();
    }
    const why = missing
      ? "It may have been moved, renamed or deleted."
      : /^(EPERM|EACCES)$/.test(code)
        ? "macOS didn\u2019t allow it. In System Settings \u203A Privacy & Security \u203A Files & Folders, check that Pilcrow may use the folder this file is in. Then try again."
        : /^(EFBIG|EISDIR)$/.test(code)
          ? null
          : "If the file lives in iCloud, it may still be downloading. Give it a moment and try again.";
    const answer = await ask(
      `Couldn\u2019t open \u201C${basename(path)}\u201D`,
      [why, `Details: ${errText(e)}${code ? ` (${code})` : ""}`].filter(Boolean),
      [["ok", "Close"], ...(/^(EFBIG|EISDIR)$/.test(code) ? [] : [["again", "Try again", true]])],
    );
    return answer === "again" ? openPath(path) : false;
  }
}

async function openDialog() {
  try {
    const paths = await dialogs.open(cur.path ? dirname(cur.path) : storage.get("dir", ""));
    if (paths?.length) {
      storage.set("dir", dirname(paths[0]));
      for (const p of paths) await openPath(p);
    }
  } catch (e) {
    toast(`The Open dialog didn\u2019t open: ${errText(e)}`);
  }
}

async function openFolder() {
  try {
    const path = await dialogs.folder(files.root() || storage.get("dir", ""));
    if (!path) return;
    files.setRoot(path);
    showSide("files");
  } catch (e) {
    toast(`The Open dialog didn\u2019t open: ${errText(e)}`);
  }
}

function closeFolder() {
  if (files.root()) files.setRoot("");
}

function newTab() {
  flushEdits();
  if (!isDisposable(cur) || cur.sample) openInTab("");
  focusEditor();
}

async function pickSavePath(title, tab) {
  const name = stripExt(tab.name) + (/\.(markdown|mdown|mkd|txt)$/i.exec(tab.name)?.[0] || ".md");
  const path = await dialogs.save(title, name, tab.path ? dirname(tab.path) : storage.get("dir", ""));
  if (!path) return null;
  storage.set("dir", dirname(path));
  return path;
}

let saving = false;
let renaming = Promise.resolve();

// as: ask for a new place to save to, and carry on there.
async function save(as = false) {
  commitTitle();
  flushEdits();
  const tab = cur;
  let path = "";
  await renaming;
  if (saving || !tabs.includes(tab)) return false;
  if (tab === cur) flushEdits();
  saving = true;
  try {
    if (tab.path && !as) {
      const mtime = await retry(() => modTime(tab.path), null, [150, 400, 900]).catch((e) => {
        if (errCode(e) === "ENOENT") return 0;
        throw e;
      });
      if (!mtime) {
        tab.gone = true;
        paintState();
        const answer = await ask(
          `\u201C${tab.name}\u201D isn\u2019t where it was`,
          [
            "Another app moved or deleted it after you opened it.",
            "Saving it here makes a new file in its old place. If it was moved or renamed, the other copy stays as it is.",
          ],
          [
            ["cancel", "Cancel"],
            ["here", "Save here"],
            ["as", "Save as\u2026", true],
          ],
        );
        if (answer === "as") as = true;
        else if (answer !== "here") return false;
      } else if (mtime !== tab.mtime) {
        const answer = await ask(
          `\u201C${tab.name}\u201D changed outside Pilcrow`,
          [
            "Another app saved this file after you opened it.",
            "Replacing it loses that version. Loading it loses the changes you haven\u2019t saved, and Undo can\u2019t bring them back.",
          ],
          [
            ["reload", "Load their version"],
            ["over", "Replace it"],
            ["cancel", "Cancel", true],
          ],
        );
        if (answer === "reload") {
          const { text } = tab;
          const file = await readFile(tab.path);
          switchTab(tab);
          flushEdits();
          if (tab.text !== text) {
            toast("You made more changes meanwhile, so your version was kept.", ...DISMISS);
            return false;
          }
          resetTab(file.text, { path: tab.path, name: tab.name, fmt: file.fmt, mtime: file.mtime, tree: file.tree });
          return false;
        } else if (answer !== "over") return false;
      }
    }
    path = (!as && tab.path) || (await pickSavePath(as ? "Save as" : "Save this document", tab));
    if (!path) return false;
    if (await openElsewhere(tab, path)) {
      toast(`\u201C${shortName(path)}\u201D is open in another tab. Close that tab first, or use another name.`, ...DISMISS);
      return false;
    }
    if (tab === cur) flushEdits();
    const text = tab.text;
    showSaveStatus(tab, "Saving\u2026");
    const file = encode(text, tab.fmt, tab.saved);
    const mtime = await fs.write(path, file.text, file.fmt.encoding);
    const moved = path !== tab.path;
    Object.assign(tab, { path, name: basename(path), saved: text, fmt: file.fmt, mtime, sample: false, gone: false });
    // Relative pictures can be found now that the document has a folder.
    if (moved && tab === cur) canvas.redraw();
    addRecent(path);
    showSaveStatus(tab, "Saved", 2000);
    backup(tab);
    files.changed([dirname(path)]);
    if (moved || as) toastWhere("Saved", path);
    return true;
  } catch (e) {
    showSaveStatus(null);
    logError("Saving", tab.path || tab.name, e);
    const message = `Couldn\u2019t save: ${whyNot(e, path || tab.path || "")}`;
    if (fileRefused(e)) toast(message + " Save your changes in another file instead.", "Save as\u2026", () => tabs.includes(tab) && (switchTab(tab), save(true)), true);
    else toast(message, ...DISMISS);
    return false;
  } finally {
    saving = false;
  }
}

// Is this file open in another tab, perhaps under another spelling of its name
// or through a link?
async function openElsewhere(tab, path) {
  const id = (p) => fs.stat(p).then((info) => info.id, () => null);
  const target = await id(path);
  for (const t of tabs) if (t !== tab && t.path && (samePath(t.path, path) || (target && (await id(t.path)) === target))) return true;
  return false;
}

const toastWhere = (done, path) => toast(`${done} \u201C${shortName(path)}\u201D`, "Show in Finder", () => fs.reveal(path).catch(() => {}));

// ---------------------------------------------------------------- the title

// The tab whose name is being edited in the title field.
let titleTab = null;

// Take what was typed in the title: the suggested name of a new document, or
// the new name of a document's file.
function commitTitle() {
  const tab = titleTab;
  if (!tab) return;
  titleTab = null;
  const title = $("#title");
  const changed = title.value !== tab.name;
  const typed = title.value.trim();
  // Taken by a shortcut rather than by clicking away: carry on in the document.
  if (document.activeElement === title) focusEditor();
  if (!changed) return;
  if (tab.path) {
    const name = renamed(tab.name, typed);
    if (name && name !== tab.name) renaming = renaming.then(() => renameFile(tab, name));
  } else {
    tab.name = typed || "Untitled";
    backup(tab);
  }
  paintState();
}

async function renameFile(tab, name) {
  const old = tab.path;
  try {
    const path = await fs.rename(old, name);
    Object.assign(tab, { path, name: basename(path) });
    if (tabs.includes(tab)) backup(tab);
    storage.set("recents", recents().map((p) => (samePath(p, old) ? path : p)));
    updateMenu();
    paintState();
    files.changed([dirname(path)]);
  } catch (e) {
    const why = {
      EEXIST: `\u201C${shortName(name)}\u201D already exists in this folder.`,
      EINVAL: "File names can\u2019t contain / or :, or start with a dot.",
      ENAMETOOLONG: "That name is too long for a file.",
      ENOENT: "The file isn\u2019t where it was, so it couldn\u2019t be renamed.",
    }[errCode(e)];
    if (!why) logError("Renaming", old, e);
    toast(why || `Couldn\u2019t rename: ${whyNot(e, old)}`);
  }
}

// ---------------------------------------------------------------- exporting

const EXPORTS = { pdf: "PDF", html: "HTML", docx: "Word" };

// type: "pdf", "html" or "docx".
async function exportAs(type) {
  flushEdits();
  const tab = cur;
  if (tab.broken) return toast("The canvas can\u2019t show this document, so it can\u2019t be exported.");
  const title = stripExt(tab.name);
  let path = "";
  try {
    path = await dialogs.save(`Export as ${EXPORTS[type]}`, `${title}.${type}`, tab.path ? dirname(tab.path) : storage.get("dir", ""), type);
    if (!path) return;
    // The menu bar works while the panel is up, so another tab may be showing.
    if (!tabs.includes(tab)) return;
    switchTab(tab);
    flushEdits();
    if (type === "html") await fs.write(path, await toPage(canvas.view.state.doc, title, prefs.font, portable(tab.path)));
    else if (type === "docx") {
      // Another tab may be showing by the time the rest has loaded.
      const { doc } = canvas.view.state;
      const { toWord } = await import("./word.js");
      const paper = /-(US|CA|MX|CL|CO|PH|VE)\b/i.test(navigator.language) ? "letter" : "a4";
      await fs.writeBytes(path, await toWord(doc, { title, font: prefs.font, paper, ...forWord(tab.path) }));
    } else {
      // Give pictures a few seconds to arrive rather than print "Loading…".
      const { text } = tab;
      for (let i = 0; i < 100 && $(".doc .img.wait"); i++) await new Promise((r) => setTimeout(r, 50));
      const changed = () => cur !== tab || tab.text !== text;
      if (!changed() && $(".doc .img.wait")) {
        const answer = await ask("Some pictures haven\u2019t loaded", "The PDF would say \u201CLoading\u2026\u201D where they go. You can cancel and try again in a moment.", [
          ["anyway", "Export without them"],
          ["cancel", "Cancel", true],
        ]);
        if (answer !== "anyway") return;
      }
      if (changed()) return toast("The document changed, so the PDF wasn\u2019t made.");
      document.documentElement.dataset.pdf = "";
      await call("exportPDF", { path }).finally(() => delete document.documentElement.dataset.pdf);
    }
    toastWhere("Exported", path);
  } catch (e) {
    logError("Exporting", tab.name, e);
    toast(`Couldn\u2019t export: ${whyNot(e, path)}`, ...DISMISS);
  }
}

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|hei[cf]|avif|bmp|tiff?|ico)$/i;
const IMAGE_TYPES = { jpg: "jpeg", svg: "svg+xml", tif: "tiff", ico: "x-icon" };

// How an exported page reaches what is on this Mac from any folder: pictures
// go into the page itself, and links get their full address. Either gives null
// for an address to leave as it is.
const portable = (docPath) => ({
  image: async (src) => {
    const path = localPath(src, docPath);
    const ext = IMAGE_FILE.exec(path || "")?.[1].toLowerCase();
    const file = ext && (await call("read", { path }).catch(() => null));
    return file ? `data:image/${IMAGE_TYPES[ext] || ext};base64,${file.data}${/#.*$/.exec(src)?.[0] || ""}` : null;
  },
  link: async (href) => {
    const path = localPath(href, docPath);
    if (!path || !(await fs.stat(path).catch(() => null))) return null;
    return new URL("file://" + path.split("/").map(encodeURIComponent).join("/")).href + (/[?#].*$/.exec(href)?.[0] || "");
  },
});

// The same for a Word file. The app makes every picture one that Word can show.
const forWord = (docPath) => ({
  picture: async (src) => {
    const path = localPath(src, docPath);
    const from = /^(https?:|data:image\/)/i.test(src) ? { url: src } : IMAGE_FILE.test(path || "") ? { path } : null;
    return from && fs.picture(from).catch(() => null);
  },
  link: async (href) => (safeLink(href) ? (await portable(docPath).link(href)) || href : null),
});

function copyRichText() {
  flushEdits();
  if (cur.broken) return toast("The canvas can\u2019t show this document, so it can\u2019t be copied as rich text.");
  copyRich(toRichText(canvas.view.state.doc), cur.text).then(
    () => toast("Copied as rich text"),
    (e) => toast(`Copying didn\u2019t work: ${errText(e)}`),
  );
}

const copyMarkdown = () => {
  flushEdits();
  copyText(cur.text).then(
    () => toast("Markdown copied"),
    () => toast("Copying didn\u2019t work. Use the Markdown view and copy from there."),
  );
};

// When the window comes forward, pick up changes another app saved, unless
// you have unsaved edits of your own.
async function checkDisk() {
  const tab = cur;
  if (!tab.path || dialogOpen || saving) return;
  const path = tab.path;
  const mtime = await modTime(path).catch((e) => (errCode(e) === "ENOENT" ? -1 : 0));
  if (tab !== cur || tab.path !== path) return;
  if (tab.gone !== mtime < 0) {
    tab.gone = mtime < 0;
    paintState();
  }
  flushEdits();
  if (mtime <= 0 || mtime === tab.mtime || isDirty()) return;
  const file = await readFile(path).catch(() => null);
  if (tab !== cur) return;
  flushEdits();
  if (!file || tab.path !== path || isDirty()) return;
  if (file.text === tab.text) {
    tab.mtime = file.mtime;
    tab.fmt = file.fmt;
    return backup();
  }
  const top = $("#desk").scrollTop;
  resetTab(file.text, { path, name: tab.name, fmt: file.fmt, mtime: file.mtime, tree: file.tree });
  $("#desk").scrollTop = top;
  toast("Updated with changes made outside Pilcrow");
}

async function makeDefault() {
  try {
    await call("makeDefault");
    toast("Markdown files now open in Pilcrow.");
    $("#offer").hidden = true;
    storage.set("offeredDefault", true);
    return true;
  } catch (e) {
    toast(`macOS didn\u2019t change it: ${errText(e)}`);
    return false;
  }
}

// ---------------------------------------------------------------- images

const imageCache = new Map();

// The file a relative, absolute, ~ or file: address means. Null when it isn't
// a file, or the document has no folder to look in yet.
function localPath(address, docPath) {
  if (/^[a-z][a-z\d+.-]*:/i.test(address) && !/^file:/i.test(address)) return null;
  let path = address.replace(/^file:\/\//i, "").split(/[?#]/)[0];
  try {
    path = decodeURIComponent(path);
  } catch {}
  if (path.startsWith("~/")) path = home + path.slice(1);
  if (path.startsWith("/")) return path;
  return path && docPath ? dirname(docPath) + "/" + path : null;
}

// Where an image can be loaded from, or why it can't be shown.
async function resolveImage(src, docPath) {
  if (!src) return {};
  if (/^(data:image\/|blob:)/i.test(src)) return { url: src };
  if (/^https?:\/\//i.test(src)) return { url: src };
  if (/^[a-z][a-z\d+.-]*:/i.test(src) && !/^file:/i.test(src)) return { why: "This kind of address can\u2019t be shown" };
  const path = localPath(src, docPath);
  if (!path) return { why: "Save the document first, so its folder is known" };
  if (imageCache.has(path)) return imageCache.get(path);
  const result = fs.stat(path).then(
    (info) => (info.isDirectory ? { why: "No picture found at this path" } : { url: fileURL(path) + "?v=" + Math.round(info.mtime) }),
    () => ({ why: "No picture found at this path" }),
  );
  imageCache.set(path, result);
  result.then((r) => {
    if (!r.url) imageCache.delete(path);
  });
  return result;
}

// The shortest path from the document's folder to a file.
function relativePath(docPath, target) {
  const from = dirname(docPath).split("/");
  const to = target.split("/");
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  return i < 2 ? target : [...from.slice(i).map(() => ".."), ...to.slice(i)].join("/");
}

// ---------------------------------------------------------------- commands

const cmd = (name, spec) => ({ name, ...spec });

const markActive = (name) => (state) => {
  const { from, to, empty, $from } = state.selection;
  return empty ? !!schema.marks[name].isInSet(state.storedMarks || $from.marks()) : state.doc.rangeHasMark(from, to, schema.marks[name]);
};

// In the Markdown view, nothing but text goes into a block of code.
const notInCode = (command) => (view) => !cm.inCode(view.state) && command(view);

const headingCommand = (level) =>
  cmd("Heading " + level, {
    md: "#".repeat(level) + " text",
    keys: `Mod-Alt-${level}`,
    cv: toggleHeading(level),
    src: setLinePrefix(() => "#".repeat(level) + " "),
    on: (s) => s.selection.$from.parent.type === nodes.heading && s.selection.$from.parent.attrs.level === level,
  });

// Each command: cv runs it on the canvas, src in the Markdown view, ui opens
// a popover instead; on says whether its button shows pressed, off whether
// it is disabled.
const COMMANDS = {
  undo: cmd("Undo", {
    icon: "undo-2",
    keys: "Mod-Z",
    cv: undo,
    src: (view) => cm.undo(view),
    off: () => (sourceActive() ? !cm.undoDepth(source.state) : !undoDepth(canvas.view.state)),
  }),
  redo: cmd("Redo", {
    icon: "redo-2",
    keys: "Mod-Shift-Z",
    cv: redo,
    src: (view) => cm.redo(view),
    off: () => (sourceActive() ? !cm.redoDepth(source.state) : !redoDepth(canvas.view.state)),
  }),
  text: cmd("Text", {
    label: "Text",
    md: "no marks",
    keys: "Mod-Alt-0",
    cv: setBlock(nodes.paragraph),
    src: setLinePrefix(() => ""),
    on: (s) => s.selection.$from.parent.type === nodes.paragraph,
  }),
  h1: headingCommand(1),
  h2: headingCommand(2),
  h3: headingCommand(3),
  h4: headingCommand(4),
  h5: headingCommand(5),
  h6: headingCommand(6),
  bold: cmd("Bold", { icon: "bold", md: "**text**", keys: "Mod-B", cv: toggle("strong"), src: wrapSelection("**"), on: markActive("strong") }),
  italic: cmd("Italic", { icon: "italic", md: "*text*", keys: "Mod-I", cv: toggle("em"), src: wrapSelection("*"), on: markActive("em") }),
  strike: cmd("Strikethrough", {
    icon: "strikethrough",
    md: "~~text~~",
    keys: "Mod-Shift-X",
    cv: toggle("strike"),
    src: wrapSelection("~~"),
    on: markActive("strike"),
  }),
  code: cmd("Inline code", { icon: "code", md: "`text`", keys: "Mod-E", cv: toggle("code"), src: wrapSelection("`"), on: markActive("code") }),
  clear: cmd("Clear formatting", { icon: "remove-formatting", keys: "Mod-\\", cv: clearFormatting, src: clearSource }),
  bullet: cmd("Bulleted list", {
    icon: "list",
    md: "- item",
    keys: "Mod-Shift-8",
    cv: toggleList("bullet"),
    src: setLinePrefix(() => "- "),
    on: (s) => listKind(s) === "bullet",
  }),
  ordered: cmd("Numbered list", {
    icon: "list-ordered",
    md: "1. item",
    keys: "Mod-Shift-7",
    cv: toggleList("ordered"),
    src: setLinePrefix((i) => `${i + 1}. `),
    on: (s) => listKind(s) === "ordered",
  }),
  task: cmd("Task list", {
    icon: "list-todo",
    md: "- [ ] item",
    keys: "Mod-Shift-9",
    cv: toggleList("task"),
    src: setLinePrefix(() => "- [ ] "),
    on: (s) => listKind(s) === "task",
  }),
  outdent: cmd("Move item out", {
    icon: "indent-decrease",
    keys: "Shift-Tab",
    cv: liftItem,
    src: (view) => cm.inListItems(view.state) && cm.indentLess(view),
    off: (s) => (sourceActive() ? !source || !cm.inListItems(source.state) : !liftItem(s)),
  }),
  indent: cmd("Nest item", {
    icon: "indent-increase",
    md: "two spaces before the item",
    keys: "Tab",
    cv: sinkItem,
    src: (view) => cm.inListItems(view.state) && cm.indentMore(view),
    off: (s) => (sourceActive() ? !source || !cm.inListItems(source.state) : !sinkItem(s)),
  }),
  link: cmd("Link", {
    icon: "link",
    label: "Link",
    md: "[text](address)",
    keys: "Mod-K",
    ui: () => linkDialog(),
    src: wrapSelection("[", "](https://)", "text", [2, 10]),
    on: (s) => !!linkAt(s),
  }),
  image: cmd("Image", { icon: "image", label: "Image", md: "![description](address)", ui: () => imageDialog() }),
  quote: cmd("Quote", {
    icon: "quote",
    label: "Quote",
    md: "> text",
    keys: "Mod-Shift-B",
    cv: toggleQuote,
    src: setLinePrefix(() => "> "),
    on: (s) => !!ancestor(s, ["blockquote"]),
  }),
  codeblock: cmd("Code block", {
    icon: "square-code",
    label: "Code",
    md: "```js",
    keys: "Mod-Alt-C",
    cv: toggleCodeBlock,
    src: insertBlockText("```\n\n```", 4),
    on: (s) => s.selection.$from.parent.type === nodes.code_block,
  }),
  table: cmd("Table", { icon: "table", label: "Table", md: "| a | b |", ui: (anchor) => tableDialog(anchor), on: (s) => isInTable(s) }),
  rule: cmd("Divider", {
    icon: "minus",
    label: "Divider",
    md: "---",
    cv: insertBlock(nodes.horizontal_rule.create()),
    // It goes after the line, so after a closing fence is fine.
    src: (view) => !cm.inCode(view.state, view.state.doc.lineAt(view.state.selection.main.to).to) && insertDivider(view),
  }),
  footnote: cmd("Footnote", { icon: "asterisk", label: "Footnote", md: "text[^1]", cv: insertFootnote, src: notInCode(insertFootnoteText) }),
  spelling: cmd("Spelling and grammar", {
    icon: "spell-check",
    ui: () => {
      focusEditor();
      showSpelling().catch(() => {});
    },
  }),
  find: cmd("Find and replace", { icon: "search", keys: "Mod-F", ui: () => (find.isOpen() ? find.close() : find.open()), pressed: () => !!find?.isOpen() }),
};

const TOOLBAR = [
  ["undo", "redo"],
  ["text", "h1", "h2", "h3", "more"],
  ["bold", "italic", "strike", "code", "clear"],
  ["bullet", "ordered", "task", "outdent", "indent"],
  ["link", "image", "table", "quote", "codeblock", "rule", "footnote"],
  ["spelling", "find"],
];

function runCommand(name, anchor) {
  const c = COMMANDS[name];
  closeMenu();
  hideTip();
  if (c.ui && !(sourceActive() && c.src)) return c.ui(anchor || toolButtons[name]);
  if (sourceActive()) {
    canvasToText();
    if (name !== "undo" && name !== "redo") cm.isolate(source);
    c.src(source);
    source.focus();
  } else {
    sourceToCanvas();
    canvas.run(c.cv);
  }
  paintToolbar();
}

const toolButtons = {};

function buildToolbar() {
  for (const group of TOOLBAR) {
    $("#tools").append(
      h(
        "div",
        { className: "grp" },
        ...group.map((name) => {
          if (name === "more") {
            const more = (toolButtons.more = h("button", {
              type: "button",
              html: icons["chevron-down"],
              aria: { label: "More headings", haspopup: "menu" },
            }));
            more.onmousedown = (e) => e.preventDefault();
            more.onclick = () => {
              menuList(more, ["h4", "h5", "h6"].map((k) => [k.toUpperCase(), () => runCommand(k)])).classList.add("narrow");
              placeMenu(more);
            };
            return more;
          }
          const c = COMMANDS[name];
          const level = /^h(\d)$/.exec(name);
          const button = (toolButtons[name] = h("button", { type: "button", id: "t-" + name, aria: { label: c.name } }));
          if (level) {
            button.className = "h";
            button.append("H" + level[1]);
          } else {
            if (c.icon) button.innerHTML = icons[c.icon];
            if (c.label) button.append(h("span", { className: c.icon ? "lbl" : "", textContent: c.label }));
          }
          button.onmousedown = (e) => e.preventDefault();
          button.onclick = () => runCommand(name, button);
          attachTip(button, c);
          return button;
        }),
      ),
    );
  }
}

function paintToolbar() {
  find?.changed();
  const state = canvas.view.state;
  const src = sourceActive();
  // In the Markdown view, what the Markdown at the cursor is.
  const here = src && source ? cm.activeFormats(source.state) : null;
  for (const name in toolButtons) {
    const c = COMMANDS[name];
    const button = toolButtons[name];
    if (!c) {
      const parent = state.selection.$from.parent;
      button.setAttribute("aria-pressed", here ? here.has("h4") || here.has("h5") || here.has("h6") : parent.type === nodes.heading && parent.attrs.level > 3);
      continue;
    }
    if (c.on || c.pressed) button.setAttribute("aria-pressed", c.pressed ? c.pressed() : here ? here.has(name) : !src && c.on(state));
    if (c.off) button.disabled = !!c.off(state);
  }
  paintWhere();
}

// ---------------------------------------------------------------- tooltips and menus

let tipTimer;
const hideTip = () => {
  clearTimeout(tipTimer);
  $("#tip").hidden = true;
};

function attachTip(button, c) {
  const show = () => {
    const tip = $("#tip");
    tip.replaceChildren(c.name);
    tip.hidden = false;
    const r = button.getBoundingClientRect();
    const w = tip.offsetWidth;
    tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
    tip.style.top = r.bottom + 8 + "px";
  };
  button.onpointerenter = (e) => {
    if (e.pointerType !== "touch") {
      clearTimeout(tipTimer);
      tipTimer = setTimeout(show, 280);
    }
  };
  button.onpointerleave = button.onblur = hideTip;
  button.onfocus = () => {
    if (button.matches(":focus-visible")) show();
  };
}

// A tooltip of plain text, unless text() is empty. place(rect, tip) gives its
// left and top.
function attachTextTip(element, text, place, delay) {
  element.onpointerenter = () => {
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => {
      const label = element.isConnected && text();
      if (!label) return;
      const tip = $("#tip");
      tip.replaceChildren(label);
      tip.hidden = false;
      const [left, top] = place(element.getBoundingClientRect(), tip);
      tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, left)) + "px";
      tip.style.top = top + "px";
    }, delay);
  };
  element.onpointerleave = hideTip;
}

// To the right of the sidebar, clear of the rows around it.
const attachSideTip = (row, text) =>
  attachTextTip(row, text, (r, tip) => [$("#side").getBoundingClientRect().right + 6, (r.top + r.bottom - tip.offsetHeight) / 2], 600);

let openMenu = null;
let menuButton = null;

function closeMenu() {
  slash?.close();
  if (openMenu) {
    openMenu.remove();
    openMenu = null;
    if (menuButton?.ariaExpanded) menuButton.ariaExpanded = "false";
    canvas.hold(null);
  }
}

// A popover under (or above) an element or a rectangle.
function showMenu(anchor, ...children) {
  closeMenu();
  hideTip();
  openMenu = h("div", { className: "menu" }, ...children);
  menuButton = anchor.matches?.("button") ? anchor : null;
  document.body.append(openMenu);
  return placeMenu(anchor);
}

function placeMenu(anchor) {
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
  const w = openMenu.offsetWidth;
  const hgt = openMenu.offsetHeight;
  openMenu.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + "px";
  openMenu.style.top = Math.max(8, r.bottom + 6 + hgt > innerHeight - 8 ? r.top - hgt - 6 : r.bottom + 6) + "px";
  return openMenu;
}

const within = (n, low, high) => Math.max(low, Math.min(high, n));

// Put a popover above or below what it is about, centred on it where there is
// room, with its arrow pointing there. r: { left, right, top, bottom }, plus
// topX and bottomX when the arrow should point elsewhere than the middle.
function point(box, r, { above, area = { left: 0, right: innerWidth } }) {
  const x = (above ? r.topX : r.bottomX) ?? (r.left + r.right) / 2;
  const left = within(x - box.offsetWidth / 2, area.left + 8, Math.max(area.left + 8, area.right - box.offsetWidth - 8));
  box.style.left = left + "px";
  box.style.top = (above ? r.top - box.offsetHeight - 10 : r.bottom + 10) + "px";
  let arrow = box.querySelector(":scope>.arrow");
  if (!arrow) box.append((arrow = h("div", { className: "arrow" })));
  arrow.style.left = within(x - left, 16, box.offsetWidth - 16) + "px";
  box.classList.toggle("above", above);
  return box;
}

// A form that changes something in the document. What it is about stays marked
// while the form has the cursor.
function showPopover(anchor, ...children) {
  showMenu(anchor, ...children);
  openMenu.classList.add("pop");
  return pointInWindow(openMenu, anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor);
}

// Below if there is room, otherwise above.
function pointInWindow(box, r, area) {
  const above = r.bottom + 10 + box.offsetHeight > innerHeight - 8 && r.top - box.offsetHeight - 10 > 8;
  point(box, r, { above, area });
  // Something taller than the window leaves room on neither side.
  const top = parseFloat(box.style.top);
  const kept = within(top, 8, Math.max(8, innerHeight - box.offsetHeight - 8));
  box.style.top = kept + "px";
  box.querySelector(":scope>.arrow").hidden = kept !== top;
  return box;
}

// items: "-" for a rule, a string for a note, or [label, action, hint].
const menuList = (anchor, items) =>
  showMenu(
    anchor,
    ...items.map((item) =>
      item === "-"
        ? h("hr")
        : typeof item == "string"
          ? h("p", { textContent: item })
          : h(
              "button",
              {
                type: "button",
                onclick: () => {
                  closeMenu();
                  item[1]();
                },
              },
              item[0],
              item[2] && h("span", {}, item[2]),
            ),
    ),
  );

document.addEventListener(
  "pointerdown",
  (e) => {
    if (!openMenu || openMenu.contains(e.target)) return;
    closeMenu();
    // A second click on a menu's own button only closes it.
    const button = menuButton;
    if (e.button || !button?.contains(e.target)) return;
    const skip = (click) => click.stopPropagation();
    button.parentNode.addEventListener("click", skip, true);
    addEventListener("pointerup", () => setTimeout(() => button.parentNode.removeEventListener("click", skip, true)), { once: true });
  },
  true,
);
addEventListener(
  "keydown",
  (e) => {
    // The slash menu, the quick reference and a tab drag see to their own Escape.
    if (e.key === "Escape" && (slash.isOpen() || reference.isOpen() || tabDragging())) return;
    if (e.key === "Escape" && openMenu) {
      e.preventDefault();
      closeMenu();
      focusEditor();
    } else if (e.key === "Escape" && find.isOpen() && !dialogOpen && !e.isComposing && (!e.target.matches("input") || e.target.closest("#find"))) {
      e.preventDefault();
      find.close();
    }
  },
  true,
);

const field = (label, props) => {
  const input = h("input", { spellcheck: false, autocomplete: "off", ...props });
  return [input, h("label", {}, label, input)];
};

// Accept "example.com" and "me@example.com" as well as full addresses.
// image: a picture's address, which is never an email address (icon@2x.png).
const normalizeAddress = (s, image = false) => {
  s = s.trim();
  if (!image && /^[\w.+-]+@[\w-]+\.[\w.]+$/.test(s)) return "mailto:" + s;
  if (/^[\w-]+(\.[\w-]+)+(\/|$|\?)/.test(s) && !/\.(md|markdown|html?|png|jpe?g|gif|svg|webp|hei[cf]|avif|bmp|tiff?|ico|pdf|txt)$/i.test(s)) return "https://" + s;
  return s;
};

// The lines a range covers: the arrow points at the middle of the nearest one.
function rangeRect(from, to) {
  const view = canvas.view;
  const range = document.createRange();
  const a = view.domAtPos(from);
  const b = view.domAtPos(to);
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  const lines = from === to ? [] : [...range.getClientRects()].filter((r) => r.width);
  if (!lines.length) {
    const { left, top, bottom } = view.coordsAtPos(from);
    return { left, right: left, top, bottom };
  }
  const line = (edge) => lines.filter((r) => Math.abs(r.bottom - edge.bottom) < 4);
  const middle = (rects) => (Math.min(...rects.map((r) => r.left)) + Math.max(...rects.map((r) => r.right))) / 2;
  return {
    left: Math.min(...lines.map((r) => r.left)),
    right: Math.max(...lines.map((r) => r.right)),
    top: Math.min(...lines.map((r) => r.top)),
    bottom: Math.max(...lines.map((r) => r.bottom)),
    topX: middle(line(lines[0])),
    bottomX: middle(line(lines.at(-1))),
  };
}

function linkDialog() {
  const state = canvas.view.state;
  const existing = linkAt(state);
  const { from, to, $from } = state.selection;
  if (!$from.parent.inlineContent || $from.parent.type.spec.code) return toast("Links can\u2019t go inside code.");
  const range = existing ? { from: existing.from, to: existing.to } : { from, to };
  const sameBlock = state.doc.resolve(range.from).sameParent(state.doc.resolve(range.to));
  const label = sameBlock ? state.doc.textBetween(range.from, range.to) : "";
  // The text can only be edited when the range is plain text in one block.
  let editable = sameBlock;
  state.doc.nodesBetween(range.from, range.to, (node) => {
    if (node.isInline && !node.isText) editable = false;
  });
  const [address, addressField] = field("Address", {
    value: existing ? existing.mark.attrs.href : /^https?:\/\/\S+$/.test(label) ? label : "",
    placeholder: "https://",
  });
  const [text, textField] = field("Text", { value: label, spellcheck: true });
  const form = h(
    "form",
    {},
    addressField,
    editable ? textField : null,
    h(
      "div",
      { className: "row" },
      existing
        ? h("button", {
            type: "button",
            className: "btn",
            textContent: "Remove link",
            onclick: () => {
              closeMenu();
              canvas.run(removeLink(range));
            },
          })
        : null,
      h("button", { className: "btn pri", textContent: existing ? "Update" : "Add link" }),
    ),
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    const href = normalizeAddress(address.value);
    if (!href) return address.focus();
    closeMenu();
    canvas.run(setLink(range, href, editable ? text.value || href : null));
  };
  showPopover(rangeRect(range.from, range.to), form);
  canvas.hold(range);
  (editable && !label && !existing ? text : address).focus();
  address.select();
}

function imageDialog() {
  const src = sourceActive();
  if (src && cm.inCode(source.state)) return toast("Pictures can\u2019t go inside code.");
  const state = canvas.view.state;
  const existing = !src && state.selection.node?.type === nodes.image ? state.selection.node.attrs : null;
  const [address, addressField] = field("Address or file path", {
    value: existing?.src || "",
    placeholder: "https:// or pictures/photo.png",
  });
  const picked = src ? source.state.sliceDoc(source.state.selection.main.from, source.state.selection.main.to) : "";
  const [alt, altField] = field("Alt text", { value: existing?.alt || (picked.includes("\n") ? "" : picked), spellcheck: true });
  const choose = h("button", {
    type: "button",
    className: "btn",
    textContent: "Choose file\u2026",
    onclick: async () => {
      const menu = openMenu;
      try {
        const picked = await dialogs.image(cur.path ? dirname(cur.path) : "");
        if (picked && openMenu === menu) {
          const p = cur.path ? relativePath(cur.path, picked) : picked;
          address.value = p.split("/").map(encodeURIComponent).join("/");
          alt.focus();
        }
      } catch (e) {
        toast(`The Open dialog didn\u2019t open: ${errText(e)}`);
      }
    },
  });
  const form = h(
    "form",
    {},
    addressField,
    altField,
    h("div", { className: "row" }, choose, h("button", { className: "btn pri", textContent: existing ? "Update" : "Add image" })),
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    const url = normalizeAddress(address.value, true);
    if (!url) return address.focus();
    closeMenu();
    if (src) {
      canvasToText();
      // A selection over several lines isn't the description: the image goes after it.
      const sel = source.state.selection.main;
      const from = picked.includes("\n") ? sel.to : sel.from;
      const to = sel.to;
      const text = imageMarkdown(url, alt.value);
      cm.isolate(source);
      source.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
      source.focus();
    } else canvas.run(setImage({ src: url, alt: alt.value, title: existing?.title ?? null }));
  };
  if (src) {
    showPopover(toolButtons.image, form);
    return address.focus();
  }
  const { from, to } = state.selection;
  showPopover(existing ? canvas.view.nodeDOM(from) : rangeRect(from, to), form);
  if (!existing) canvas.hold({ from, to });
  address.focus();
}

function tableDialog(anchor) {
  const src = sourceActive();
  if (!src && isInTable(canvas.view.state)) return tableMenu();
  const note = h("p", { textContent: "Pick a size" });
  const grid = h("div", { className: "grid", tabIndex: -1 });
  const cells = [];
  const mark = (rows, cols) => {
    cells.forEach((c, i) => c.classList.toggle("on", Math.floor(i / 8) < rows && i % 8 < cols));
    note.textContent = rows
      ? `${cols} ${cols > 1 ? "columns" : "column"}, ${rows} ${rows > 1 ? "rows" : "row"} with the heading`
      : "Pick a size";
  };
  grid.onpointerleave = () => mark(0, 0);
  for (let i = 0; i < 48; i++) {
    const rows = Math.floor(i / 8) + 1;
    const cols = (i % 8) + 1;
    const cell = h("button", {
      type: "button",
      aria: { label: `${cols} by ${rows}` },
      onclick: () => {
        closeMenu();
        if (src) {
          insertBlockText(markdownTable(rows, cols), 2)(source);
          source.focus();
        } else canvas.run(insertBlock(makeTable(rows, cols), true));
      },
    });
    cell.onpointerenter = cell.onfocus = () => mark(rows, cols);
    cells.push(cell);
    grid.append(cell);
  }
  showPopover(anchor || toolButtons.table, grid, note);
  if (!src) canvas.hold(canvas.view.state.selection);
  grid.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- the floating bar (links, images)

const bubble = h("div", { className: "bub", hidden: true });
document.body.append(bubble);
bubble.onmousedown = (e) => {
  if (!e.target.closest("a")) e.preventDefault();
};
let bubbleKey = "";

// ---------------------------------------------------------------- the table's button and menu

const tableButton = h("button", {
  type: "button",
  className: "tablebtn",
  html: icons.ellipsis,
  title: "Table",
  hidden: true,
  aria: { label: "Table", haspopup: "menu", expanded: "false" },
});
document.body.append(tableButton);
tableButton.onmousedown = (e) => e.preventDefault();
tableButton.onclick = () => tableMenu();

function tableMenu() {
  const state = canvas.view.state;
  if (!isInTable(state)) return;
  const cell = ancestor(state, ["table_cell", "table_header"]);
  const align = cell?.node.attrs.align || state.selection.$headCell?.nodeAfter?.attrs.align || null;
  const t = tableCommands;
  const item = (label, command, on) => [label, () => canvas.run(command), on ? h("i", { html: icons.check }) : null];
  menuList(tableButton, [
    item("Add row above", t.addRowBefore),
    item("Add row below", t.addRowAfter),
    item("Add column before", t.addColumnBefore),
    item("Add column after", t.addColumnAfter),
    "-",
    item("Align column left", alignColumn("left"), align === "left"),
    item("Center column", alignColumn("center"), align === "center"),
    item("Align column right", alignColumn("right"), align === "right"),
    "-",
    item("Delete row", t.deleteRow),
    item("Delete column", t.deleteColumn),
    item("Delete table", t.deleteTable),
  ]);
  tableButton.ariaExpanded = "true";
}

// Just right of the table's top corner, where it covers nothing.
function paintTableButton() {
  const { view } = canvas;
  const menuUp = openMenu && menuButton === tableButton;
  const table = prefs.view !== "markdown" && (view.hasFocus() || menuUp) && isInTable(view.state) && ancestor(view.state, ["table"]);
  const dom = table && view.nodeDOM(table.pos);
  const wrap = dom?.getBoundingClientRect?.();
  const grid = (dom?.matches?.("table") ? dom : dom?.querySelector?.("table"))?.getBoundingClientRect();
  const desk = $("#desk").getBoundingClientRect();
  const size = 26;
  if (!wrap || !grid || grid.bottom < desk.top + size || grid.top > desk.bottom - size) {
    tableButton.hidden = true;
    return;
  }
  tableButton.hidden = false;
  tableButton.style.left = Math.min(Math.min(grid.right, wrap.right) + 8, desk.right - size - 6) + "px";
  tableButton.style.top = within(grid.top, desk.top + 6, grid.bottom - size) + "px";
}

function paintBubble() {
  paintTableButton();
  const state = canvas.view.state;
  const view = canvas.view;
  let key = "";
  let rect;
  let build;
  const link = linkAt(state);
  const isImage = state.selection.node?.type === nodes.image;
  if (prefs.view !== "markdown" && (view.hasFocus() || bubble.contains(document.activeElement)) && !openMenu) {
    if (isImage) {
      key = "img" + state.selection.node.attrs.src;
      rect = view.nodeDOM(state.selection.from)?.getBoundingClientRect();
      build = () => [
        h("em", { textContent: state.selection.node.attrs.src || "No address" }),
        h("button", { type: "button", textContent: "Edit", onclick: imageDialog }),
        h("button", { type: "button", textContent: "Remove", onclick: () => canvas.run((s, d) => (d(s.tr.deleteSelection()), true)) }),
      ];
    } else if (link && state.selection.empty) {
      const href = link.mark.attrs.href;
      const safe = safeHref(href);
      key = "l" + href;
      rect = { ...rangeRect(link.from, link.to), below: true };
      build = () => [
        safe
          ? h("a", {
              href: safe,
              textContent: href,
              onclick: (e) => {
                e.preventDefault();
                openURL(safe);
              },
            })
          : h("em", { textContent: href }),
        h("button", { type: "button", textContent: "Edit", onclick: linkDialog }),
        h("button", { type: "button", textContent: "Remove", onclick: () => canvas.run((s, d) => removeLink(linkAt(s))(s, d)) }),
      ];
    }
  }
  const desk = $("#desk").getBoundingClientRect();
  if (!rect || rect.bottom < desk.top || rect.top > desk.bottom) {
    bubble.hidden = true;
    bubbleKey = "";
    return;
  }
  if (key !== bubbleKey || bubble.hidden) {
    bubble.replaceChildren(...build());
    bubbleKey = key;
    bubble.hidden = false;
  }
  const above = !rect.below;
  point(bubble, rect, { above, area: desk });
  // Scrolled half out of view, it stays at the edge and points at nothing.
  const top = parseFloat(bubble.style.top);
  const kept = within(top, desk.top + 6, Math.max(desk.top + 6, desk.bottom - bubble.offsetHeight - 6));
  bubble.style.top = kept + "px";
  bubble.querySelector(".arrow").hidden = kept !== top;
}

// ---------------------------------------------------------------- outline, status bar, counts

let headings = [];
let paintedOutline = "";
let outlineTab = "";

function paintOutline() {
  headings = [];
  canvas.view.state.doc.descendants((node, pos) => {
    if (node.type === nodes.heading) headings.push({ pos, level: node.attrs.level, text: node.textContent || "Empty heading" });
    return !node.isTextblock && node.type !== nodes.table;
  });
  const key = JSON.stringify(headings.map((x) => [x.level, x.text]));
  if (key !== paintedOutline) {
    paintedOutline = key;
    const top = Math.min(...headings.map((x) => x.level));
    $("#noheads").hidden = headings.length > 0;
    // Only what differs: this runs for every key typed in a heading.
    const list = $("#heads");
    // Another document starts afresh, so its current heading is brought into view.
    if (outlineTab !== cur.id) list.replaceChildren();
    outlineTab = cur.id;
    while (list.children.length > headings.length) list.lastChild.remove();
    let button = list.firstChild;
    headings.forEach((x, i) => {
      if (!button) {
        button = h("button", { type: "button", onclick: () => jumpToHeading(i) });
        list.append(button);
      }
      const depth = String(x.level - top);
      const name = x.level === top ? "top" : "";
      if (button.textContent !== x.text) button.textContent = x.text;
      if (button.className !== name) button.className = name;
      if (button.style.getPropertyValue("--d") !== depth) button.style.setProperty("--d", depth);
      button = button.nextSibling;
    });
  }
  markOutline();
}

const calm = matchMedia("(prefers-reduced-motion:reduce)");

// Put the cursor at a place on the canvas and glide to it. find() gives the element
// to bring to that far below the top.
function glideTo(pos, find, below) {
  const { view } = canvas;
  const desk = $("#desk");
  const { scrollTop, scrollLeft } = desk;
  scrollLead = "canvas";
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos), -1)));
  // WebKit shows where the cursor was when the canvas gets the focus back,
  // whatever it is told, so do that first and come back.
  view.focus();
  desk.scrollTo(scrollLeft, scrollTop);
  const at = find().getBoundingClientRect();
  const r = desk.getBoundingClientRect();
  const aside = at.left < r.left || at.left > r.right - 60;
  // Drawing a long document on the way would be slow. See CLAUDE.md.
  const behavior = calm.matches || view.state.doc.childCount > 1000 ? "instant" : "smooth";
  desk.scrollTo({ top: scrollTop + at.top - r.top - below, left: scrollLeft + (aside ? at.left - r.left - 28 : 0), behavior });
}

// The number last followed to a note, which its arrow goes back to.
let cameFrom = null;

// el: a footnote's number in the text, or the arrow after its note.
function openFootnote(el) {
  const { view } = canvas;
  const named = (selector, name, label) => [...view.dom.querySelectorAll(selector)].find((x) => noteKey(x.dataset[name]) === noteKey(label));
  let target;
  let pos;
  if (el.matches(".fr")) {
    cameFrom = el;
    target = named(".fn", "fn", el.dataset.fr);
    if (!target) return;
    const text = target.querySelector(":scope>div");
    pos = view.posAtDOM(text, text.childNodes.length);
  } else {
    const label = el.closest(".fn").dataset.fn;
    const here = cameFrom?.isConnected && noteKey(cameFrom.dataset.fr) === noteKey(label);
    target = here ? cameFrom : named(".fr", "fr", label);
    if (!target) return;
    pos = view.posAtDOM(target.parentNode, [...target.parentNode.childNodes].indexOf(target) + 1);
  }
  glideTo(pos, () => target, $("#desk").clientHeight / 3);
  target.animate([{ backgroundColor: "var(--accentwash)" }, { backgroundColor: "transparent" }], { duration: 1600, easing: "ease-in" });
}

// The note itself, where the pointer rests on its number.
function showNote(e) {
  const mark = e.target.closest?.(".fr");
  if (!mark || mark.onpointerenter) return;
  const text = () => {
    const note = [...canvas.view.dom.querySelectorAll(".fn")].find((x) => noteKey(x.dataset.fn) === noteKey(mark.dataset.fr));
    const words = note?.querySelector(":scope>div").innerText.trim();
    return words && h("span", { className: "note", textContent: words.length > 300 ? words.slice(0, 300).trimEnd() + "\u2026" : words });
  };
  const place = (r, tip) => [(r.left + r.right - tip.offsetWidth) / 2, r.bottom + 8 + tip.offsetHeight > innerHeight ? r.top - tip.offsetHeight - 8 : r.bottom + 8];
  attachTextTip(mark, text, place, 280);
  mark.onpointerenter();
}

function jumpToHeading(i) {
  flushEdits();
  const target = headings[i];
  if (!target) return;
  scrollLead = prefs.view === "markdown" ? "source" : "canvas";
  if (prefs.view !== "markdown") {
    const { doc } = canvas.view.state;
    glideTo(target.pos + 1 + doc.nodeAt(target.pos).content.size, () => canvas.view.nodeDOM(target.pos), 28);
  }
  if (prefs.view !== "canvas") {
    const offsets = headingOffsets(true);
    if (offsets[i] != null) {
      source.dispatch({
        selection: { anchor: offsets[i] },
        effects: linkedActive() ? [] : cm.scrollToTop(offsets[i]),
      });
      if (prefs.view === "markdown") source.focus();
    }
  }
  tuckSidebar();
  outlineBy = "cursor";
  markOutline(i);
}

// Where each heading starts in the Markdown. While you type there, the places
// from before do until the canvas catches up, which finds them again.
function headingOffsets(now = false) {
  if (now || !sourceTimer) startsNow(now);
  return starts.tab === cur ? starts.headings : [];
}

// The outline follows the cursor until you scroll, and then what is in view.
let outlineBy = "cursor";
let outlineFrame = 0;
function followOutline(by = outlineBy) {
  outlineBy = by;
  outlineFrame ||= requestAnimationFrame(() => {
    outlineFrame = 0;
    if (outlineShown()) markOutline();
  });
}

// The heading of the section the cursor is in, or the one at the top of the
// view. At the very end of a document that is the last one, which may never
// reach the top. -1 above the first heading.
function currentHeading() {
  // A document the canvas can't show has no headings here, and can't be parsed.
  if (!headings.length || cur.broken) return -1;
  const last = (test) => headings.findLastIndex((_, i) => test(i));
  if (outlineBy === "cursor") {
    const inSource = sourceActive();
    const at = inSource ? source.state.selection.main.head : canvas.view.state.selection.head;
    const offsets = inSource && headingOffsets();
    return last((i) => (inSource ? offsets[i] : headings[i].pos) <= at);
  }
  const side = prefs.view === "split" ? scrollLead : prefs.view === "markdown" ? "source" : "canvas";
  const el = scrollers[side]();
  if (el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2) return headings.length - 1;
  const top = el.getBoundingClientRect().top + 60;
  if (side === "source") {
    const offsets = headingOffsets();
    const at = source.lineBlockAtHeight(top - source.documentTop).from;
    return last((i) => offsets[i] <= at);
  }
  return last((i) => canvas.view.nodeDOM(headings[i].pos)?.getBoundingClientRect?.().top <= top);
}

// Highlight a heading in the outline, and keep it in sight there.
function markOutline(index = currentHeading()) {
  const current = index < 0 && headings.length ? 0 : index;
  [...$("#heads").children].forEach((b, i) => {
    const on = i === current;
    if (on === (b.getAttribute("aria-current") === "true")) return;
    b.setAttribute("aria-current", on);
    if (!on) return;
    // Only the list moves, and the cursor stays where it is.
    const list = $("#outline").getBoundingClientRect();
    const r = b.getBoundingClientRect();
    if (r.top < list.top + 8) $("#outline").scrollTop += r.top - list.top - 8;
    else if (r.bottom > list.bottom - 8) $("#outline").scrollTop += r.bottom - list.bottom + 8;
  });
}

// The status bar names what the cursor is in, and its Markdown.
function paintWhere() {
  const where = $("#where");
  if (sourceActive()) {
    const line = source.state.doc.lineAt(source.state.selection.main.head);
    where.replaceChildren(`Line ${line.number}, column ${source.state.selection.main.head - line.from + 1}`);
    return;
  }
  const state = canvas.view.state;
  const parent = state.selection.$from.parent;
  const node = state.selection.node || parent;
  const parts = [];
  const add = (label, md) => parts.push(h("span", { textContent: label }), ...(md ? [h("code", { textContent: md })] : []));
  const kind = listKind(state);
  if (ancestor(state, ["blockquote"])) add("Quote", ">");
  const fn = ancestor(state, ["footnote_def"]);
  if (fn) add("Footnote", "[^" + fn.node.attrs.label + "]:");
  if (kind) add(...{ bullet: ["Bulleted list", "-"], ordered: ["Numbered list", "1."], task: ["Task list", "- [ ]"] }[kind]);
  if (isInTable(state)) add("Table", "| a | b |");
  const type = node.type.name;
  if (type === "heading") add("Heading " + node.attrs.level, "#".repeat(node.attrs.level));
  else if (type === "code_block") add("Code block", "```" + node.attrs.lang);
  else if (type === "html_block") add("HTML", "<tag>");
  else if (type === "frontmatter") add("Front matter", "---");
  else if (type === "horizontal_rule") add("Divider", "---");
  else if (type === "image") add("Image", "![description](address)");
  else if (!parts.length) add("Text");
  for (const k of ["bold", "italic", "strike", "code", "link"]) if (COMMANDS[k].on(state)) add(COMMANDS[k].name, COMMANDS[k].md);
  where.replaceChildren(...parts);
}

const canvasText = () => {
  const { doc } = canvas.view.state;
  return doc.textBetween(0, doc.content.size, "\n");
};

let countTimer;
function paintWords() {
  clearTimeout(countTimer);
  countTimer = setTimeout(() => {
    const words = countWords(canvasText());
    $("#words span").textContent = `${words.toLocaleString()} ${words === 1 ? "Word" : "Words"}`;
    if (countCard.isConnected) fillCounts();
  }, 120);
}

// The rest of what there is to count, on a card above the word count.
const countCard = h("div", { className: "counts" });
countCard.setAttribute("role", "status");

function fillCounts() {
  const c = countAll(canvasText());
  const row = (label, value) => h("div", {}, label, h("b", { textContent: value }));
  const time = (n) => (n < 60 ? `${n} min` : `${Math.floor(n / 60).toLocaleString()} hr ${n % 60} min`);
  countCard.replaceChildren(
    row("Words", c.words.toLocaleString()),
    row("Characters", c.characters.toLocaleString()),
    row("Sentences", c.sentences.toLocaleString()),
    h("hr"),
    row("Reading time", time(c.reading)),
    row("Speaking time", time(c.speaking)),
  );
}

function showCounts() {
  flushEdits();
  fillCounts();
  showMenu($("#words"), countCard);
  $("#words").setAttribute("aria-expanded", true);
}

// ---------------------------------------------------------------- views and scroll sync

// In split view the two sides scroll together, matched block by block.
const scrollers = { canvas: () => $("#desk"), source: () => source.scrollDOM };
let scrollLead = "canvas";
let anchorCache = { list: [] };
// Otherwise these would keep a closed tab around.
const forgetPlaces = () => {
  anchorCache = { list: [] };
  starts = { tab: null, text: "", headings: [], blocks: [] };
  startsWanted = null;
};

// Where headings and blocks start in the Markdown: see findStarts.
let starts = { tab: null, text: "", headings: [], blocks: [] };
let startsWanted = null;

// Bring that up to date. For a long document it takes a while, and is false
// until then, unless told to wait: the places from before will have to do.
function startsNow(wait = false) {
  const tab = cur;
  const { text } = tab;
  if (starts.tab === tab && starts.text === text) return true;
  if (wait || !isLong(text)) starts = { tab, text, ...findStarts(parseMdast(text)) };
  else if (startsWanted !== text) {
    startsWanted = text;
    parseInBackground(text, "starts").then((tree) => {
      if (startsWanted !== text) return;
      startsWanted = null;
      if (!tree) return;
      starts = { tab, text, ...findStarts(tree) };
      followOutline();
    });
  }
  return starts.tab === tab && starts.text === text;
}
let leadFrame = 0;
let followFrame = 0;
let scrollGen = 0;

// Pairs of (offset in the Markdown, position on the canvas) for each block.
function anchors() {
  const doc = canvas.view.state.doc;
  if (anchorCache.text === cur.text && anchorCache.d === doc) return anchorCache.list;
  if (!startsNow()) return anchorCache.tab === cur ? anchorCache.list : [];
  const list = [];
  const walk = (md, parent, base) => {
    const pmChildren = [];
    parent.forEach((child, offset) => {
      if (!(parent === doc && child.type === nodes.paragraph && !child.content.size)) pmChildren.push([child, base + offset]);
    });
    if (md.length !== pmChildren.length) return;
    md.forEach(([offset, inner], i) => {
      const [child, pos] = pmChildren[i];
      list.push({ off: offset, pos });
      if (inner) walk(inner, child, pos + 1);
    });
  };
  walk(starts.blocks, doc, 0);
  anchorCache = { tab: cur, text: cur.text, d: doc, list };
  return list;
}

// Finding an element takes time in a long document, so only when it is needed.
function blockTop({ pos }) {
  const { view } = canvas;
  const at = Math.min(pos, view.state.doc.content.size);
  const dom = view.nodeDOM(at) || view.domAtPos(at).node;
  return (dom.getBoundingClientRect ? dom : dom.parentElement).getBoundingClientRect().top;
}

function anchorTop(side, i, list) {
  const el = scrollers[side]();
  if (i < 0) return 0;
  if (i >= list.length) return el.scrollHeight;
  const origin = el.getBoundingClientRect().top - el.scrollTop;
  return (
    (side === "canvas"
      ? blockTop(list[i])
      : source.documentTop + source.lineBlockAt(Math.min(list[i].off, source.state.doc.length)).top) - origin
  );
}

// Where a side is scrolled to, as a block index and the fraction through it.
// atCursor: measure at the cursor rather than at the matching screen point.
function scrollPosition(side, atCursor) {
  const el = scrollers[side]();
  const list = anchors();
  const range = el.scrollHeight - el.clientHeight;
  let down = range > 0 ? (el.scrollTop / range) * el.clientHeight : 0;
  if (atCursor) {
    const c =
      side === "canvas" ? canvas.view.coordsAtPos(canvas.view.state.selection.head) : source.coordsAtPos(source.state.selection.main.head);
    if (!c) return null;
    down = c.top - el.getBoundingClientRect().top;
  }
  const y = el.scrollTop + down;
  let lo = -1;
  let hi = list.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (anchorTop(side, mid, list) <= y + 1) lo = mid;
    else hi = mid;
  }
  const a = anchorTop(side, lo, list);
  const b = anchorTop(side, hi, list);
  return { i: lo, part: b > a ? Math.min(1, Math.max(0, (y - a) / (b - a))) : 0, down };
}

function applyScroll(side, pos, onlyIfHidden) {
  const gen = ++scrollGen;
  const el = scrollers[side]();
  const step = (attempt) => {
    if (gen !== scrollGen || canvasTimer || sourceTimer) return;
    const list = anchors();
    const a = anchorTop(side, pos.i, list);
    const y = a + (anchorTop(side, pos.i + 1, list) - a) * pos.part;
    if (onlyIfHidden && !attempt && y > el.scrollTop + 24 && y < el.scrollTop + el.clientHeight - 48) return;
    const target = Math.round(Math.max(0, Math.min(el.scrollHeight - el.clientHeight, y - pos.down)));
    const moved = Math.abs(target - el.scrollTop);
    if (moved > 1) el.scrollTop = target;
    // CodeMirror measures lines lazily, so settle over a few frames.
    if (side === "source" && attempt < 4 && (moved > 1 || !attempt)) requestAnimationFrame(() => step(attempt + 1));
  };
  step(0);
}

const other = (side) => (side === "canvas" ? "source" : "canvas");
const linkedActive = () => prefs.view === "split" && prefs.linked && !canvasTimer && !sourceTimer;

function onScroll(side) {
  if (side !== scrollLead || leadFrame) return;
  leadFrame = requestAnimationFrame(() => {
    leadFrame = 0;
    if (linkedActive()) applyScroll(other(scrollLead), scrollPosition(scrollLead));
  });
}

// Keep the other side showing what you're typing.
function followCursor() {
  if (followFrame) return;
  followFrame = requestAnimationFrame(() => {
    followFrame = 0;
    if (!linkedActive() || !(focusSide === "source" ? source.hasFocus : canvas.view.hasFocus())) return;
    const pos = scrollPosition(focusSide, true);
    if (pos) applyScroll(other(focusSide), pos, true);
  });
}

let wantedView = "";
function setView(view) {
  wantedView = view;
  if (view !== "canvas" && !source) return loadSource().then(() => source && wantedView === view && setView(view));
  flushEdits();
  if (cur.broken && view !== "markdown")
    return toast("The canvas can\u2019t show this document yet, but its Markdown is safe to edit.");
  const from = prefs.view === "split" ? scrollLead : prefs.view === "markdown" ? "source" : "canvas";
  const pos = view !== prefs.view ? scrollPosition(from) : null;
  const typedIn = prefs.view === "split" ? focusSide : prefs.view === "markdown" ? "source" : "canvas";
  const typeIn = view === "markdown" ? "source" : "canvas";
  const carried = view !== prefs.view && typedIn !== typeIn ? carryCursor(typedIn) : null;
  prefs.view = view;
  savePrefs();
  focusSide = typeIn;
  if (view !== "canvas") syncSource();
  applyPrefs();
  find.refresh();
  (view === "markdown" ? source : canvas.view).focus({ preventScroll: true });
  scrollLead = view === "split" ? from : view === "markdown" ? "source" : "canvas";
  if (carried) showCursor(typeIn, carried.down);
  if (pos) for (const side of view === "split" ? ["canvas", "source"] : [scrollLead]) if (!carried || side !== typeIn) applyScroll(side, pos);
}

// Carry the selection to the other side: { down } where the cursor stood in view, or null.
function carryCursor(side) {
  if (!source || cur.broken) return null;
  syncSource();
  const { state } = canvas.view;
  const el = scrollers[side]();
  const sel = side === "canvas" ? state.selection : source.state.selection.main;
  const at = side === "canvas" ? canvas.view.coordsAtPos(sel.head) : source.coordsAtPos(sel.head);
  const top = el.getBoundingClientRect().top;
  const down = at && at.top >= top && at.top < top + el.clientHeight ? at.top - top : null;
  if (side === "canvas") {
    const head = sourceOffset(state.doc, cur.gen, cur.text, sel.head, !sel.empty && sel.head < sel.anchor);
    if (head == null) return null;
    const anchor = sel.empty ? head : sourceOffset(state.doc, cur.gen, cur.text, sel.anchor, sel.anchor < sel.head) ?? head;
    source.dispatch({ selection: { anchor, head } });
  } else {
    const head = canvasSelection(state.doc, cur.gen, cur.text, sel.head);
    if (!head) return null;
    const anchor = sel.empty ? head : canvasSelection(state.doc, cur.gen, cur.text, sel.anchor) || head;
    canvas.view.dispatch(state.tr.setSelection(TextSelection.between(anchor.$head, head.$head)));
  }
  return { down };
}

// Scroll a side to its cursor, down from the top as given, or to the middle.
function showCursor(side, down) {
  if (side === "source") return source.dispatch({ effects: cm.scrollToDown(source.state.selection.main.head, down) });
  const el = scrollers.canvas();
  const at = canvas.view.coordsAtPos(canvas.view.state.selection.head);
  el.scrollTop += at.top - el.getBoundingClientRect().top - (down ?? el.clientHeight / 2);
}

const outlineShown = () => prefs.sidebar && prefs.side === "outline";

function setSidebar(shown, side = prefs.side) {
  prefs.sidebar = shown;
  prefs.side = side;
  savePrefs();
  applyPrefs();
}

const showSide = (side) => setSidebar(true, side);

// In a narrow window the sidebar covers the page, so it goes once used.
function tuckSidebar() {
  if (innerWidth <= 700) {
    prefs.sidebar = false;
    applyPrefs();
  }
}

const applyPrefs = () => canvas.redrawing(paintPrefs);

function paintPrefs() {
  document.body.dataset.mode = prefs.view;
  $("#side").hidden = !prefs.sidebar;
  $("#sidebar").setAttribute("aria-pressed", prefs.sidebar);
  $("#files").hidden = prefs.side !== "files";
  $("#outline").hidden = prefs.side !== "outline";
  document.querySelectorAll("[data-side]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.side === prefs.side));
  files.show(prefs.sidebar && prefs.side === "files");
  if (booted) followOutline();
  document.documentElement.style.setProperty("--size", prefs.size + "px");
  document.documentElement.dataset.font = prefs.font;
  $("#linked").hidden = prefs.view !== "split";
  $("#linked").setAttribute("aria-pressed", prefs.linked);
  document.documentElement.dataset.width = prefs.width;
  document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.view === prefs.view));
  call("viewState", { view: prefs.view, sidebar: prefs.sidebar, outline: outlineShown(), linked: prefs.linked, width: prefs.width }).catch(() => {});
  paintToolbar();
  paintBubble();
  source?.requestMeasure();
}

// ---------------------------------------------------------------- the Markdown view

// These belong to the menu bar, which runs them through the actions below.
const menuKeys = new Set([
  ...Object.values(COMMANDS)
    .filter((c) => c.keys)
    .map((c) => c.keys.replace(/-([A-Z])$/, (_, k) => "-" + k.toLowerCase())),
  ...["Mod-[", "Mod-]", "Mod-g", "Mod-/"],
]);
// CodeMirror, and its view: null until the Markdown side is first on show.
let cm = null;
let sourceStates = null;
let sourceLoad = null;

// Resolves once there is a source, or it has been said that there can't be.
const loadSource = () =>
  (sourceLoad ||= import("./source-view.js").then(
    (module) => {
      const made = module.createSource($("#src"), {
        menuKeys,
        onEdit: onSourceChange,
        onSelect: (u) => {
          if (u.focusChanged && u.view.hasFocus) focusSide = "source";
          paintToolbar();
          if (u.selectionSet && u.view.hasFocus) {
            followOutline("cursor");
            followCursor();
          }
        },
      });
      cm = module;
      source = made.view;
      sourceStates = made.newState;
      source.scrollDOM.addEventListener(
        "scroll",
        () => {
          followOutline();
          onScroll("source");
        },
        { passive: true },
      );
      showSource();
    },
    (e) => {
      sourceLoad = null;
      logError("Loading", "the Markdown view", e);
      toast("The Markdown view didn\u2019t open. Quit Pilcrow and open it again.", ...DISMISS);
    },
  ));

// Put the current tab's text in the Markdown view.
function showSource() {
  if (!source) return;
  const tab = cur;
  if (tab.cms) return source.setState(tab.cms);
  const text = tab.opened ?? tab.text;
  source.setState(sourceStates(text));
  tab.opened = null;
  tab.cmStale = text !== tab.text;
  if (!tab.sel) return;
  const [anchor, head] = tab.sel.source.map((n) => within(n || 0, 0, text.length));
  source.dispatch({ selection: { anchor, head } });
}

// ---------------------------------------------------------------- app actions, menus

// What the menu bar's items run, by name.
const actions = {
  new: newTab,
  open: openDialog,
  openFolder,
  closeFolder,
  save: () => save(),
  saveAs: () => save(true),
  exportPDF: () => exportAs("pdf"),
  exportHTML: () => exportAs("html"),
  exportWord: () => exportAs("docx"),
  copyMarkdown,
  copyRich: copyRichText,
  find: () => find.open(),
  findNext: () => find.next(),
  findPrev: () => find.prev(),
  close: () => closeTab(),
  next: () => cycleTab(1),
  prev: () => cycleTab(-1),
  sidebar: () => setSidebar(!prefs.sidebar),
  outline: () => setSidebar(!outlineShown(), "outline"),
  canvas: () => setView("canvas"),
  split: () => setView("split"),
  markdown: () => setView("markdown"),
  linked: () => toggleLinked(),
  bigger: () => setSize(prefs.size + 1),
  smaller: () => setSize(prefs.size - 1),
  actualSize: () => {
    setSize(17);
    zoom.set(1);
  },
  narrow: () => restyle({ width: "narrow" }),
  medium: () => restyle({ width: "medium" }),
  wide: () => restyle({ width: "wide" }),
  makeDefault,
  tour: () => {
    flushEdits();
    const tour = tabs.find((t) => t.sample);
    if (tour) {
      switchTab(tour);
      resetTab(SAMPLE, { name: "A tour of Pilcrow", sample: true });
    } else openInTab(SAMPLE, { name: "A tour of Pilcrow", sample: true });
    focusEditor();
  },
  reference: () => reference.open(),
  copyErrors,
  clearRecents: () => {
    storage.set("recents", []);
    updateMenu();
  },
};
// Every formatting command is also reachable from the menu bar.
for (const name of Object.keys(COMMANDS)) actions[name] ||= () => runCommand(name);

// Change how the page is set, staying at the same place in it.
function restyle(changes) {
  const place = zoom.place();
  Object.assign(prefs, changes);
  savePrefs();
  applyPrefs();
  zoom.scrollTo(place);
}

const setSize = (size) => restyle({ size: Math.max(13, Math.min(26, size)) });

// How large the canvas is, in the status bar when it isn't 100%.
function paintZoom(value) {
  $("#zoom").hidden = value === 1;
  $("#zoom").textContent = Math.round(value * 100) + "%";
}

function toggleLinked() {
  prefs.linked = !prefs.linked;
  savePrefs();
  applyPrefs();
  if (prefs.linked) onScroll(scrollLead);
}

// The native menu bar shows the recent files.
function updateMenu() {
  call("setRecents", { paths: recents(), labels: recents().map(tilde) }).catch(() => {});
}

const reference = createReference({ commands: COMMANDS, keyLabel });

function buildActions() {
  const button = h(
    "button",
    { type: "button", id: "export", html: icons.share, aria: { haspopup: "menu" } },
    h("span", { textContent: "Export" }),
  );
  button.onclick = () =>
    menuList(button, [
      ["Export as PDF\u2026", actions.exportPDF],
      ["Export as Word\u2026", actions.exportWord],
      ["Export as HTML\u2026", actions.exportHTML],
      ["Copy as Rich Text", actions.copyRich],
    ]);
  $("#acts").append(button);
  const toggle = $("#sidebar");
  toggle.innerHTML = icons["panel-left"];
  toggle.onclick = actions.sidebar;
  // Under the bar rather than over it.
  attachTextTip($("#state"), savedWhere, (r, tip) => [(r.left + r.right - tip.offsetWidth) / 2, $("#bar").getBoundingClientRect().bottom + 4], 280);
  attachTip(toggle, { name: "Sidebar" });
  document.querySelectorAll("[data-side]").forEach((b) => (b.onclick = () => showSide(b.dataset.side)));
}

// ---------------------------------------------------------------- start up

// Before a document asks for them: a font that arrives later lays the whole page out again.
for (const font of prefs.font === "serif" ? ["JetBrains Mono", "Literata"] : ["JetBrains Mono"])
  for (const style of ["normal", "italic"]) document.fonts.load(`${style} 14px "${font}"`);

addEventListener("error", (e) => {
  if (e.error) {
    logError("Unexpected problem", "", e.error.stack || e.error);
    toast("Something went wrong in Pilcrow. Your work is backed up as you type.", ...DISMISS);
  }
});


// The code block's language list: all of it, or what matches the text typed in the field.
const languageMenu = (() => {
  let menu = null;
  let choices = [];
  let active = 0;
  const isOpen = () => !!menu && openMenu === menu;
  // -1 highlights nothing, so Return keeps what the field has.
  const highlight = (index) => {
    choices[active]?.classList.remove("active");
    active = index < 0 ? -1 : within(index, 0, choices.length - 1);
    choices[active]?.classList.add("active");
    choices[active]?.scrollIntoView({ block: "nearest" });
  };
  // Exact spellings first, then names; short names from two letters, and the middle of a name from three.
  const matching = (typed) => {
    const q = typed.trim().toLowerCase();
    const tests = [
      (l) => l.spellings.includes(q),
      (l) => l.spellings[0].startsWith(q),
      (l) => q.length > 1 && l.spellings.some((s) => s.startsWith(q)),
      (l) => q.length > 2 && l.spellings[0].includes(q),
    ];
    const found = [];
    for (const test of tests) for (const l of LANGUAGE_LIST) if (!found.includes(l) && test(l)) found.push(l);
    return found;
  };
  return {
    isOpen,
    // typed: what the field has once it has been typed in; until then, the whole list.
    open(anchor, { current, typed, choose }) {
      const check = (on) => (on ? h("i", { html: icons.check }) : null);
      const all = !typed?.trim();
      const found = all ? LANGUAGE_LIST : matching(typed);
      menu = menuList(anchor, [
        ...(all ? [["Plain text", () => choose(""), check(!current)], "-"] : []),
        ...found.map(({ name }) => [name, () => choose(name), check(name === current)]),
        ...(found.length ? [] : [`Return keeps \u201C${typed.trim()}\u201D as typed`]),
      ]);
      // The field keeps the cursor, so typing goes on filtering.
      menu.onmousedown = (e) => e.preventDefault();
      menu.classList.add("short");
      placeMenu(anchor.parentNode);
      choices = [...menu.querySelectorAll(":scope>button")];
      const ticked = choices.findIndex((b) => b.querySelector("i"));
      active = -1;
      highlight(typed == null ? ticked : 0);
      if (all) choices[Math.max(ticked, 0)]?.scrollIntoView({ block: "center" });
    },
    close: () => isOpen() && closeMenu(),
    move: (step) => highlight(Math.max(active + step, 0)),
    // Choose the highlighted language; false when there is none.
    pick() {
      const choice = isOpen() ? choices[active] : null;
      choice?.click();
      return !!choice;
    },
  };
})();

// What "/" offers: the blocks on the toolbar, and other names for them.
const SLASH = {
  text: ["paragraph", "plain", "p"],
  h1: ["h1", "title", "#"],
  h2: ["h2", "subtitle", "##"],
  h3: ["h3", "###"],
  bullet: ["ul", "unordered", "-"],
  ordered: ["ol", "1."],
  task: ["todo", "to-do", "checkbox", "checklist"],
  quote: ["blockquote", ">"],
  codeblock: ["code", "pre", "```"],
  table: ["grid"],
  image: ["picture", "photo", "img"],
  link: ["url", "href", "a"],
  rule: ["hr", "line", "---"],
  footnote: ["note", "reference"],
};
slash = createSlash({
  items: Object.entries(SLASH).map(([name, aliases]) => ({
    name,
    aliases,
    label: COMMANDS[name].name,
    icon: icons[COMMANDS[name].icon] || (name === "text" ? "T" : `H${name[1]}`),
    hint: name === "text" ? "" : COMMANDS[name].md,
  })),
  command: (name) => COMMANDS[name].cv,
  run: (name) => runCommand(name, name === "table" ? rangeRect(canvas.view.state.selection.head, canvas.view.state.selection.head) : null),
  // Over the page rather than the sidebar.
  place: (box, rect) => pointInWindow(box, rect, $("#desk").getBoundingClientRect()),
});

canvas = createEditor($("#sheet"), {
  plugins: [slash.plugin],
  // Everything else with a Command key is in the menu bar.
  shortcuts: { "Mod-y": redo },
  style: () => cur.gen.style,
  onChange: scheduleCanvasToText,
  resolveImage: (src) => resolveImage(src, cur.path),
  copyText,
  languageMenu,
  openLink: (href) => {
    const safe = safeHref(href);
    if (safe) openURL(safe);
  },
  openFootnote: (el) => {
    hideTip();
    openFootnote(el);
  },
  onSelect: (docChanged) => {
    if (!canvas || !find) return;
    if (docChanged) {
      paintOutline();
      paintWords();
    }
    paintToolbar();
    paintBubble();
    followCursor();
    followOutline("cursor");
  },
});

zoom = createZoom({
  desk: $("#desk"),
  sheet: $("#sheet"),
  apply: (value) => {
    prefs.zoom = value;
    canvas.redrawing(() => document.documentElement.style.setProperty("--zoom", value));
  },
  onStart: () => {
    closeMenu();
    bubble.hidden = true;
    scrollLead = "canvas";
  },
  onChange: (value) => {
    paintZoom(value);
    if (value !== prefs.zoom) return;
    savePrefs();
    paintBubble();
    onScroll("canvas");
  },
});

files = createFiles($("#files"), {
  currentPath: () => cur.path,
  onOpen: async (path) => {
    if (await openPath(path)) tuckSidebar();
  },
  onChoose: openFolder,
  onClose: closeFolder,
  menu: menuList,
  tip: attachSideTip,
});

find = createFind($("#find"), {
  canvas,
  source: () => source,
  cm: () => cm,
  inSource: sourceActive,
  shows: (side) => prefs.view === "split" || prefs.view === side,
  onMove: () => (scrollLead = sourceActive() ? "source" : "canvas"),
  onClose: () => (sourceActive() ? source : canvas.view).focus(),
});

canvas.view.dom.addEventListener("focus", () => {
  if (focusSide !== "canvas" && prefs.view !== "markdown") {
    focusSide = "canvas";
    sourceToCanvas();
  }
  paintToolbar();
  paintBubble();
});
canvas.view.dom.addEventListener("pointerover", showNote);
canvas.view.dom.addEventListener("blur", () => setTimeout(paintBubble, 50));
$("#desk").addEventListener(
  "scroll",
  () => {
    followOutline();
    slash.place();
    paintBubble();
    onScroll("canvas");
  },
  { passive: true },
);
for (const [side, el] of [
  ["canvas", $("#desk")],
  ["source", $("#src")],
])
  // The app says itself when a scroll begins. See CLAUDE.md.
  for (const type of ["pointerdown", "keydown", ...(isNative ? [] : ["wheel"])])
    el.addEventListener(
      type,
      (e) => {
        scrollLead = side;
        // A click that moves the cursor hands the outline back to it.
        if (type !== "keydown" || /^(Page(Up|Down)|Home|End)$/.test(e.key)) outlineBy = "view";
      },
      { passive: true, capture: true },
    );
new ResizeObserver(() => {
  if (linkedActive()) onScroll(scrollLead);
}).observe(canvas.view.dom);
$("#linked").onclick = toggleLinked;
addEventListener("resize", () => {
  paintBubble();
  slash.place();
  $("#tabs .on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
});

// A click below the last block puts the cursor at the end (adding a
// paragraph after a table, list or code block).
$("#sheet").addEventListener("mousedown", (e) => {
  if (e.target !== $("#sheet") && e.target !== canvas.view.dom) return;
  const last = canvas.view.dom.lastElementChild;
  if (!last || e.clientY < last.getBoundingClientRect().bottom) return;
  e.preventDefault();
  const view = canvas.view;
  const doc = view.state.doc;
  let tr = view.state.tr;
  if (doc.lastChild.type !== nodes.paragraph) tr = tr.insert(doc.content.size, nodes.paragraph.create());
  view.dispatch(tr.setSelection(Selection.atEnd(tr.doc)).scrollIntoView());
  view.focus();
});

buildToolbar();
buildActions();
document.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => setView(b.dataset.view)));
$("#title").onfocus = () => (titleTab = cur);
$("#title").onblur = commitTitle;
$("#title").onkeydown = (e) => {
  if (e.key === "Escape") e.target.value = cur.name;
  if (e.key === "Enter" || e.key === "Escape") {
    // Or the key press would carry on into the document.
    e.preventDefault();
    commitTitle();
    focusEditor();
  }
};
$("#font").onclick = () => {
  const tick = (on) => (on ? "\u2713" : "");
  const fonts = Object.entries(FONTS).map(([key, [label]]) => [
    label,
    () => restyle({ font: key }),
    tick(key === prefs.font),
  ]);
  const widths = Object.entries(WIDTHS).map(([key, label]) => [label, actions[key], tick(key === prefs.width)]);
  const menu = menuList($("#font"), ["Typeface", ...fonts, "-", "Line width", ...widths]);
  Object.values(FONTS).forEach(([, family], i) => (menu.children[i + 1].style.fontFamily = family));
};
$("#zoom").onclick = () => zoom.set(1);
const aboveBar = (r, tip) => [(r.left + r.right - tip.offsetWidth) / 2, r.top - tip.offsetHeight - 8];
$("#words").append(h("span"), h("i", { html: icons["chevron-down"] }));
$("#words").onclick = showCounts;
attachTextTip($("#zoom"), () => "Back to 100%", aboveBar, 280);
attachTextTip($("#font"), () => !openMenu && "Typeface and line width", aboveBar, 280);
$("#smaller").onclick = actions.smaller;
$("#bigger").onclick = actions.bigger;

// The web view keeps Control-Tab from reaching the menu bar, which lists it.
addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.key === "Tab") {
    e.preventDefault();
    reference.close();
    cycleTab(e.shiftKey ? -1 : 1);
  }
});

// The top bar is the window's title bar: drag it to move the window, and
// double-click it to zoom or minimize, as macOS is set to.
$("#bar").addEventListener("mousedown", (e) => {
  if (e.button !== 0 || e.target.closest("button,input,a,.views,select")) return;
  // Or WebKit moves the cursor to the text nearest the pointer.
  e.preventDefault();
  if (e.detail === 2) call("titlebarDoubleClick").catch(() => {});
  else if (e.detail === 1) call("dragWindow").catch(() => {});
});

// The app opens files dragged onto the window, and says when to show this.
const dropZone = h("div", { id: "drop", textContent: "Drop to open", hidden: true });
$("#main").append(dropZone);
// What it leaves alone, such as a Mail attachment that isn't a file yet, has no
// place in the document.
addEventListener(
  "drop",
  (e) => {
    if ([...(e.dataTransfer?.types || [])].includes("Files")) {
      e.preventDefault();
      e.stopPropagation();
    }
  },
  true,
);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    flushEdits();
    backup();
  }
});

// Restore the tabs from last time.
const restore = (saved, id) =>
  saved && typeof saved.text == "string"
    ? makeTab(saved.text, {
        ...(id ? { id } : {}),
        saved: saved.saved ?? saved.text,
        name: saved.name || "Untitled",
        path: saved.path || null,
        fmt: saved.fmt || {},
        mtime: saved.mtime || 0,
        sample: !!saved.sample,
        sel: saved.sel || null,
      })
    : null;

if (prefs.view !== "canvas") {
  await loadSource();
  if (!source) prefs.view = "canvas";
}
const savedTabs = storage.get("tabs", null);
for (const id of savedTabs?.ids || []) {
  const saved = storage.get("tab." + id, null);
  const tab = restore(saved, id);
  // The tour starts afresh; one edited under 1.3.0 or earlier is kept, as an unsaved document.
  if (tab?.sample && (saved.afresh || !isDirty(tab))) storage.drop("tab." + id);
  else if (tab) {
    tab.sample = false;
    tabs.push(tab);
  }
}
if (tabs.length) {
  const active = tabs.find((t) => t.id === savedTabs?.active) || tabs[0];
  cur = null;
  switchTab(active, true);
  tabs.forEach((t) => backup(t));
} else {
  // Nothing was open: the tour on the very first launch, then a blank page.
  tabs.push(cur);
  if (savedTabs || storage.get("toured", false)) resetTab("");
  else {
    resetTab(SAMPLE, { name: "A tour of Pilcrow", sample: true });
    firstTour = cur;
  }
}
storage.set("toured", true);
{
  const saved = clampZoom(prefs.zoom);
  prefs.zoom = 1;
  zoom.set(saved);
}
booted = true;
applyPrefs();
updateMenu();
checkDisk();

// What the Swift side calls.
window.pilcrow = {
  run: (name) => {
    // A shortcut tried out while the reference is up goes to the document.
    const shown = reference.isOpen();
    reference.close();
    if (!shown || name !== "reference") actions[name]?.();
  },
  open: async (paths) => {
    reference.close();
    for (const p of paths) await openPath(p);
  },
  // Before quitting, first: let saves and renames finish.
  settled: () => fs.settled(),
  // Then settle edits, back up every tab, and hand over whatever
  // the app hasn't confirmed.
  flush: () => {
    // Too late to rename a file; a new document's name is only text.
    if (!titleTab?.path) commitTitle();
    flushEdits();
    tabs.forEach((t) => backup(t));
    saveTabList();
    return storage.unsent();
  },
  // Backups stopped working, or work again (null).
  backups: showBackupProblem,
  update: showUpdate,
  // The window came forward: look for changes made by other apps.
  activated: () => checkDisk(),
  // The window is up: put the cursor in the document.
  focus: () => {
    if (dialogOpen) return;
    focusEditor();
    // Once restoring the tab has set its own scroll position.
    requestAnimationFrame(() => {
      if (prefs.view === "markdown") source.dispatch({ scrollIntoView: true });
      else canvas.view.dispatch(canvas.view.state.tr.scrollIntoView());
    });
  },
  // The paste that follows is Paste as Plain Text.
  plainPaste: () => canvas.plainPaste(),
  // Files came, went or were renamed in these folders.
  folderChanged: (paths) => files.changed(paths),
  // A scroll by hand begins at x, y.
  wheel: (x, y) => {
    const side = document.elementFromPoint(x, y)?.closest("#desk,#src");
    if (!side) return;
    scrollLead = side.id === "src" ? "source" : "canvas";
    outlineBy = "view";
  },
  // Files are being dragged over the window.
  dragging: (on) => (dropZone.hidden = !on),
  // In full screen the traffic lights are gone, so the bar needs no room for them.
  fullScreen: (on) => document.documentElement.classList.toggle("mac", !on),
  dirty: () => tabs.some((t) => isDirty(t) && !t.sample),
};
call("ready").catch(() => {});
