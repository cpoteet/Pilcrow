// The quick reference: what to type, and the shortcuts, on a card over the page.
// It is made when it opens and gone once it closes.
import { h } from "./dom.js";
import { icons } from "./icons.js";

// What turns into the real thing as it is typed on the canvas too, and what
// only the Markdown view understands.
const ANYWHERE = ["text", "bold", "italic", "strike", "code", "clear", "bullet", "ordered", "task", "indent", "outdent", "quote", "codeblock", "rule"];
const MARKDOWN = ["link", "image", "table", "footnote"];

// Where the toolbar's hint isn't all there is to type: a string is code, and one
// in an array is words.
const TYPED = {
  text: [],
  indent: [["line up with the text above"]],
  table: ["| a | b |", [" \u21A9 "], "|---|---|"],
  footnote: ["text[^1]", [" \u21A9 "], "[^1]: note"],
};

// The rest of the menu bar: each row's menu actions with their shortcuts.
export const SHORTCUTS = {
  Views: [
    ["Canvas, Split, Markdown", { canvas: "Mod-1", split: "Mod-2", markdown: "Mod-3" }],
    ["Sidebar", { sidebar: "Ctrl-Mod-S" }],
    ["Outline", { outline: "Mod-Shift-O" }],
    ["Bigger, smaller text", { bigger: "Mod-+", smaller: "Mod-−" }],
    ["Actual size", { actualSize: "Mod-0" }],
  ],
  Files: [
    ["New, open", { new: "Mod-N", open: "Mod-O" }],
    ["Open folder", { openFolder: "Mod-Alt-O" }],
    ["Save, save as", { save: "Mod-S", saveAs: "Mod-Shift-S" }],
    ["Close tab", { close: "Mod-W" }],
    ["Next, previous tab", { next: "Ctrl-Tab", prev: "Ctrl-Shift-Tab" }],
    ["Print", { print: "Mod-P" }],
  ],
  Editing: [
    ["Undo, redo", { undo: "Mod-Z", redo: "Mod-Shift-Z" }],
    ["Find and replace", { find: "Mod-F" }],
    ["Next, previous match", { findNext: "Mod-G", findPrev: "Mod-Shift-G" }],
    ["Paste as plain text", { pastePlain: "Mod-Alt-Shift-V" }],
  ],
};

// commands: the toolbar's, each with its name, md and keys.
export function createReference({ commands, keyLabel }) {
  let dialog = null;

  const typed = (pieces) => pieces.map((piece) => (Array.isArray(piece) ? piece[0] : h("code", { textContent: piece })));
  const row = (name, md, keys) => h("div", {}, h("dt", { textContent: name }), md && h("dd", {}, ...typed(md)), h("dd", {}, h("kbd", { textContent: keys.map(keyLabel).join(" ") })));
  const commandRow = (name) => {
    const { name: label, md, keys } = commands[name];
    return row(label, TYPED[name] || (md ? [md] : []), keys ? [keys] : []);
  };
  const group = (title, rows) => [h("h3", { textContent: title }), h("dl", {}, ...rows)];

  function open() {
    const card = h(
      "div",
      {},
      h(
        "header",
        {},
        h("h2", { textContent: "Quick Reference" }),
        h("button", { type: "button", className: "x", html: icons.x, aria: { label: "Close" }, onclick: close }),
      ),
      h(
        "div",
        { className: "cols" },
        h(
          "div",
          { className: "write" },
          ...group("Type it on the page or in the Markdown view", [
            row("Headings 1 to 6", ["#", [" to "], "######"], ["Mod-Alt-1\u20136"]),
            ...ANYWHERE.map(commandRow),
          ]),
          ...group("In the Markdown view. On the page, use the toolbar or /", MARKDOWN.map(commandRow)),
        ),
        h("div", {}, ...Object.entries(SHORTCUTS).flatMap(([title, rows]) => group(title, rows.map(([name, keys]) => row(name, null, Object.values(keys)))))),
      ),
      h("p", {}, "Press ", h("kbd", { textContent: "\u2318/" }), " to open this at any time. On an empty line, ", h("kbd", { textContent: "/" }), " adds any block."),
    );
    dialog = h("dialog", { className: "ref", aria: { label: "Quick Reference" } }, card);
    const closing = dialog;
    dialog.onclose = () => {
      closing.remove();
      if (dialog === closing) dialog = null;
    };
    // The card fills the dialog, so a click on the dialog itself is one outside.
    dialog.onclick = (e) => e.target === dialog && close();
    document.body.append(dialog);
    dialog.showModal();
    // Rather than its button, so that the arrow keys scroll it.
    dialog.tabIndex = -1;
    dialog.focus();
  }

  const close = () => dialog?.close();
  return { open, close, isOpen: () => !!dialog };
}
