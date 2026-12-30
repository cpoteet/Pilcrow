// The canvas: a ProseMirror editor over the Markdown document.
import { EditorState, Plugin, TextSelection } from "prosemirror-state";
import { EditorView, Decoration, DecorationSet } from "prosemirror-view";
import { Fragment, Slice, DOMSerializer } from "prosemirror-model";
import { keymap } from "prosemirror-keymap";
import { baseKeymap, chainCommands, exitCode, setBlockType, lift } from "prosemirror-commands";
import { history, undo, redo, closeHistory } from "prosemirror-history";
import { InputRule, inputRules, textblockTypeInputRule, wrappingInputRule } from "prosemirror-inputrules";
import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor } from "prosemirror-gapcursor";
import { tableEditing, goToNextCell, isInTable } from "prosemirror-tables";
import { icons } from "./icons.js";
import { cutWhole } from "./cut.js";
import { search } from "prosemirror-search";
import { createHighlightPlugin } from "prosemirror-highlight";
import { createParser } from "prosemirror-highlight/lowlight";
import { createLowlight } from "lowlight";
import { schema, nodes, marks } from "./schema.js";
import { SourceStep, keepText } from "./source-step.js";
import { markId, noteId, toNote, toText } from "./footnotes.js";
import { parseMarkdown, parsePasted, sliceToMarkdown, looksLikeMarkdown } from "./markdown.js";
import { refuseInCode } from "./typing.js";
import { languageName, languageFor, GRAMMARS } from "./languages.js";
import {
  ancestor,
  liftItem,
  sinkItem,
  tableEnter,
  tableTab,
  codeTab,
  listEnter,
  hardBreak,
  leaveCodeAtEnd,
  joinAfterList,
} from "./commands.js";

export const lowlight = createLowlight(GRAMMARS);

// Typing `**word**` and friends applies the mark and drops the markers.
const markRule = (re, markName) =>
  new InputRule(re, (state, match, start, end) => {
    if (state.doc.rangeHasMark(start, end, marks.code)) return null;
    const from = start + match[1].length;
    const inner = match[2];
    const tr = state.tr;
    const existing = state.doc.resolve(from).marks();
    return tr
      .replaceWith(from, end, schema.text(inner, marks[markName].create().addToSet(existing)))
      .removeStoredMark(marks[markName]);
  });

const rules = inputRules({
  rules: [
    textblockTypeInputRule(/^(#{1,6})\s$/, nodes.heading, (m) => ({ level: m[1].length })),
    // "[ ] " or "[x] " at the start of a list item makes it a task.
    new InputRule(/^\[([ xX])\]\s$/, (state, match, start, end) => {
      const item = ancestor(state, ["list_item"]);
      if (!item || item.node.firstChild !== state.selection.$from.parent) return null;
      return state.tr.delete(start, end).setNodeMarkup(item.pos, null, { checked: match[1] !== " " });
    }),
    wrappingInputRule(/^\s*([-+*])\s$/, nodes.bullet_list),
    wrappingInputRule(
      /^(\d+)[.)]\s$/,
      nodes.ordered_list,
      (m) => ({ start: +m[1], tight: true }),
      (m, node) => node.childCount + node.attrs.start === +m[1],
    ),
    wrappingInputRule(/^\s*>\s$/, nodes.blockquote),
    textblockTypeInputRule(/^```([\w+#-]*)\s$/, nodes.code_block, (m) => ({ lang: m[1] || "" })),
    new InputRule(/^(---|\*\*\*|___)$/, (state, match, start, end) => {
      const $start = state.doc.resolve(start);
      if ($start.parent.type !== nodes.paragraph || isInTable(state)) return null;
      // Only a whole line of dashes is a divider: keep any text after the cursor.
      if (end !== $start.end()) return null;
      const tr = state.tr.replaceWith($start.before(), $start.after(), [
        nodes.horizontal_rule.create(),
        nodes.paragraph.create(),
      ]);
      return tr.setSelection(TextSelection.near(tr.doc.resolve($start.before() + 2), 1));
    }),
    markRule(/(^|[\s(])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, "strong"),
    markRule(/(^|[\s(])~~([^~\s](?:[^~]*[^~\s])?)~~$/, "strike"),
    markRule(/(^|[\s(])`([^`]+)`$/, "code"),
    markRule(/(^|[\s(])\*([^*\s](?:[^*]*[^*\s])?)\*$/, "em"),
    markRule(/(^|[\s(])_([^_\s](?:[^_]*[^_\s])?)_$/, "em"),
  ],
});

// Markdown tables have one header row and one alignment per column, so keep
// every cell in line with the header row after each change.
const tableShape = new Plugin({
  appendTransaction(transactions, _old, state) {
    if (!transactions.some((tr) => tr.docChanged)) return null;
    let tr = null;
    state.doc.descendants((node, pos) => {
      if (node.type !== nodes.table) return !node.isTextblock;
      const aligns = [];
      node.firstChild.forEach((cell) => aligns.push(cell.attrs.align));
      node.forEach((row, rowOffset, r) =>
        row.forEach((cell, cellOffset, c) => {
          const type = r ? nodes.table_cell : nodes.table_header;
          const align = aligns[c] ?? null;
          if (cell.type !== type || cell.attrs.align !== align)
            (tr = tr || state.tr).setNodeMarkup(pos + 1 + rowOffset + 1 + cellOffset, type, { ...cell.attrs, align });
        }),
      );
      return false;
    });
    return tr;
  },
});

// Marks what a popover is about while the popover has the cursor: the text, or
// the spot where something will go.
const held = new Plugin({
  state: {
    init: () => DecorationSet.empty,
    apply: (tr, marks) => {
      const range = tr.getMeta(held);
      if (range === undefined) return marks.map(tr.mapping, tr.doc);
      if (!range) return DecorationSet.empty;
      const { from, to } = range;
      return DecorationSet.create(tr.doc, [
        from === to
          ? Decoration.widget(from, () => el("span", { className: "heldspot" }), { marks: [] })
          : Decoration.inline(from, to, { class: "held" }),
      ]);
    },
  },
  props: { decorations: (state) => held.getState(state) },
});

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

// List items: task items get a real checkbox.
class ListItemView {
  constructor(node, view, getPos) {
    this.task = node.attrs.checked != null;
    this.dom = el("li");
    this.node = node;
    if (this.task) {
      this.dom.className = "task";
      this.box = el("input", { type: "checkbox", checked: node.attrs.checked, ariaLabel: "Done" });
      this.box.onchange = () => {
        view.dispatch(view.state.tr.setNodeMarkup(getPos(), null, { checked: this.box.checked }));
      };
      const label = el("label", { className: "tick", contentEditable: "false" }, this.box);
      this.contentDOM = el("div");
      this.dom.append(label, this.contentDOM);
      this.paint(node);
    } else this.contentDOM = this.dom;
  }
  paint(node) {
    this.box.checked = node.attrs.checked;
    this.dom.classList.toggle("done", node.attrs.checked);
  }
  update(node) {
    if (node.type !== this.node.type || (node.attrs.checked != null) !== this.task) return false;
    this.node = node;
    if (this.task) this.paint(node);
    return true;
  }
  stopEvent(event) {
    return this.task && this.box.parentNode.contains(event.target);
  }
  ignoreMutation(m) {
    return m.type !== "selection" && !this.contentDOM.contains(m.target);
  }
}

// Code blocks: a language field and a Copy button above the code.
class CodeBlockView {
  constructor(node, view, getPos, copyText, languageMenu) {
    this.node = node;
    this.lang = el("input", { value: languageName(node.attrs.lang), placeholder: "Plain text", size: 1, spellcheck: false, autocomplete: "off", ariaLabel: "Code language" });
    this.fit = el("span", { className: "fit" }, this.lang);
    this.fitLang();
    const commit = () => {
      // A name left as it was keeps the spelling the file has.
      if (this.lang.value.trim() === languageName(this.node.attrs.lang)) return;
      const lang = languageFor(this.lang.value);
      if (lang !== this.node.attrs.lang)
        view.dispatch(view.state.tr.setNodeMarkup(getPos(), null, { ...this.node.attrs, lang }));
    };
    const backToCode = () => {
      commit();
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, getPos() + 1)));
      view.focus();
    };
    const pick = el("button", { type: "button", innerHTML: icons["chevron-down"], title: "Choose a language", ariaLabel: "Choose a language", ariaHasPopup: "menu" });
    const choose = (name) => {
      this.lang.value = name;
      this.fitLang();
      backToCode();
    };
    const showList = (typed) => languageMenu.open(pick, { current: languageName(this.node.attrs.lang), typed, choose });
    this.lang.onchange = commit;
    this.lang.onblur = () => languageMenu.close();
    this.lang.onclick = () => {
      if (languageMenu.isOpen()) return;
      this.lang.select();
      showList();
    };
    this.lang.oninput = () => {
      this.fitLang();
      showList(this.lang.value);
    };
    this.lang.onkeydown = (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (languageMenu.isOpen()) languageMenu.move(e.key === "ArrowDown" ? 1 : -1);
        else showList();
      } else if (e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        if (e.key === "Escape" || !languageMenu.pick()) {
          languageMenu.close();
          backToCode();
        }
      }
    };
    pick.onclick = () => {
      this.lang.focus();
      this.lang.select();
      showList();
    };
    this.copy = el("button", { type: "button", className: "copy" });
    const showCopy = (icon, label) => this.copy.replaceChildren(el("i", { innerHTML: icons[icon] || "" }), label);
    showCopy("copy", "Copy");
    let copied = 0;
    this.copy.onclick = () =>
      copyText(this.node.textContent).then(
        () => {
          showCopy("check", "Copied");
          clearTimeout(copied);
          copied = setTimeout(() => showCopy("copy", "Copy"), 1500);
        },
        () => showCopy(null, "Not allowed"),
      );
    this.head = el("div", { className: "codehead", contentEditable: "false" }, el("span", { className: "lang" }, this.fit, pick), this.copy);
    this.contentDOM = el("code", { spellcheck: false });
    this.dom = el("div", { className: "code" }, this.head, el("pre", {}, this.contentDOM));
  }
  update(node) {
    if (node.type !== this.node.type) return false;
    this.node = node;
    if (document.activeElement !== this.lang) {
      this.lang.value = languageName(node.attrs.lang);
      this.fitLang();
    }
    return true;
  }
  // The field is as wide as its text, so the arrow stays beside it.
  fitLang() {
    this.fit.dataset.value = this.lang.value || this.lang.placeholder;
  }
  stopEvent(event) {
    return this.head.contains(event.target);
  }
  ignoreMutation(m) {
    return m.type !== "selection" && !this.contentDOM.contains(m.target);
  }
}

// Images: resolved through the app (local files, relative paths), with a
// readable placeholder while loading or when the picture can't be shown.
const LOADING = "Loading\u2026";
const imageView = (resolve) =>
  class ImageView {
    constructor(node) {
      this.dom = el("span", { className: "img" });
      this.paint(node);
    }
    paint(node) {
      const sameSrc = this.node && this.node.attrs.src === node.attrs.src;
      this.node = node;
      if (sameSrc && this.img) {
        this.img.alt = node.attrs.alt;
        this.img.title = node.attrs.title || "";
        return;
      }
      const miss = (why) => {
        this.img = null;
        this.dom.className = why === LOADING ? "img miss wait" : "img miss";
        this.dom.replaceChildren(
          el("b", { textContent: node.attrs.alt || "Image" }),
          el("span", { textContent: node.attrs.src || "no address yet" }),
          ...(why ? [el("i", { textContent: why })] : []),
        );
      };
      miss(LOADING);
      resolve(node.attrs.src).then(
        (result) => {
          if (this.node.attrs.src !== node.attrs.src) return;
          if (!result.url) return miss(result.why);
          const img = el("img", { alt: this.node.attrs.alt, title: this.node.attrs.title || "" });
          img.onload = () => {
            this.dom.className = "img";
            this.dom.replaceChildren(img);
            this.img = img;
          };
          img.onerror = () => miss("This image could not be shown");
          img.src = result.url;
        },
        () => miss("This image could not be loaded"),
      );
    }
    update(node) {
      if (node.type !== nodes.image) return false;
      this.paint(node);
      return true;
    }
    selectNode() {
      this.dom.classList.add("on");
    }
    deselectNode() {
      this.dom.classList.remove("on");
    }
    ignoreMutation() {
      return true;
    }
  };

// Drawn as the schema says, but not checked for spelling.
const uncheckedView = (node) => {
  const { dom, contentDOM } = DOMSerializer.renderSpec(document, node.type.spec.toDOM(node));
  contentDOM.spellcheck = false;
  return { dom, contentDOM };
};

// Drawn as the schema says, with links between number and note.
const footnoteMarkView = (node) => {
  const { dom } = DOMSerializer.renderSpec(document, node.type.spec.toDOM(node));
  dom.id = markId(node.attrs.label);
  dom.replaceChildren(toNote(document, node.attrs.label));
  return { dom };
};
const footnoteView = (node) => {
  const { dom, contentDOM } = DOMSerializer.renderSpec(document, node.type.spec.toDOM(node));
  dom.id = noteId(node.attrs.label);
  contentDOM.className = "fnt";
  const back = toText(document, node.attrs.label);
  back.contentEditable = "false";
  const body = document.createElement("div");
  body.append(contentDOM, back);
  dom.append(body);
  // The line break that holds an empty line open would push the arrow below it.
  const update = (next) => {
    if (!next.sameMarkup(node)) return false;
    back.hidden = next.lastChild.isTextblock && !next.lastChild.content.size;
    return true;
  };
  update(node);
  return { dom, contentDOM, update };
};

const highlight = createHighlightPlugin({
  parser: createParser({
    highlight: (lang, code) => (lowlight.registered(lang) ? lowlight.highlight(lang, code) : { children: [] }),
    highlightAuto: () => ({ children: [] }),
  }),
  nodeTypes: ["code_block"],
  languageExtractor: (node) => node.attrs.lang.toLowerCase(),
});

// Backspace at the start of a block undoes its formatting before joining.
const backspace = (state, dispatch) => {
  const { $cursor } = state.selection;
  if (!$cursor || $cursor.parentOffset) return false;
  const type = $cursor.parent.type;
  if (
    type === nodes.heading ||
    ((type === nodes.code_block || type === nodes.html_block || type === nodes.frontmatter) && !$cursor.parent.content.size)
  ) {
    if (type === nodes.frontmatter) {
      if (dispatch) dispatch(state.tr.delete($cursor.before(), $cursor.after()));
      return true;
    }
    return setBlockType(nodes.paragraph)(state, dispatch);
  }
  if (joinAfterList(state, dispatch)) return true;
  const item = ancestor(state, ["list_item"]);
  if (item && $cursor.pos === item.start + 1) return liftItem(state, dispatch);
  const quote = ancestor(state, ["blockquote"]);
  return quote && $cursor.pos === quote.start + 1 ? lift(state, dispatch) : false;
};

// Front matter can only open a document, so pasted anywhere else it is a code block.
function frontMatterFits(slice, view) {
  const { selection, doc } = view.state;
  const fits = selection.from <= 1 && (doc.firstChild.type !== nodes.frontmatter || selection.to >= doc.firstChild.nodeSize);
  if (fits) return slice;
  const blocks = [];
  slice.content.forEach((node) =>
    blocks.push(node.type === nodes.frontmatter ? nodes.code_block.create({ lang: node.attrs.kind }, node.content) : node),
  );
  return new Slice(Fragment.from(blocks), slice.openStart, slice.openEnd);
}

// What a picture or a tag in the text is as plain text.
const shown = (leaf) => leaf.type.spec.leafText?.(leaf) || leaf.attrs.value || leaf.attrs.alt || "";

export function createEditor(mount, { onChange, onSelect, resolveImage, style, shortcuts, openLink, openFootnote, copyText, languageMenu, plugins: first }) {
  const plugins = [
    ...first,
    rules,
    keymap(shortcuts),
    keymap({
      Enter: chainCommands(tableEnter, listEnter),
      "Shift-Enter": chainCommands(exitCode, hardBreak),
      "Mod-Enter": chainCommands(exitCode, hardBreak),
      ArrowDown: leaveCodeAtEnd,
      Tab: chainCommands(tableTab, codeTab, sinkItem, () => true),
      "Shift-Tab": chainCommands(goToNextCell(-1), liftItem, () => true),
      Backspace: backspace,
    }),
    keymap(baseKeymap),
    history({ newGroupDelay: 600 }),
    dropCursor({ color: "var(--accent)", width: 2 }),
    gapCursor(),
    cutWhole,
    tableEditing(),
    tableShape,
    search(),
    held,
    highlight,
  ];
  const ImageView = imageView(resolveImage);
  const nodeViews = () => ({
    list_item: (node, view, getPos) => new ListItemView(node, view, getPos),
    code_block: (node, view, getPos) => new CodeBlockView(node, view, getPos, copyText, languageMenu),
    image: (node) => new ImageView(node),
    html_block: uncheckedView,
    frontmatter: uncheckedView,
    footnote_ref: footnoteMarkView,
    footnote_def: footnoteView,
  });
  const makeState = (doc) => EditorState.create({ doc, plugins });

  // What was last copied here, for pasting it without the Markdown.
  let copied = null;
  // When the menu bar last asked for a plain paste. ProseMirror goes by the Shift
  // key, which isn't down when the menu item is clicked.
  let plainAt = 0;
  const view = new EditorView(mount, {
    state: makeState(parseMarkdown("").doc),
    attributes: {
      class: "doc",
      role: "textbox",
      "aria-multiline": "true",
      "aria-label": "Document",
      spellcheck: "true",
    },
    nodeViews: nodeViews(),
    markViews: { code: uncheckedView },
    transformPasted: frontMatterFits,
    clipboardTextSerializer: ({ content }) => {
      copied = { content, markdown: sliceToMarkdown(content, style()) };
      return copied.markdown;
    },
    clipboardTextParser: (text, _$context, plain) => {
      text = text.replace(/\r\n?/g, "\n");
      plain ||= Date.now() - plainAt < 1000;
      plainAt = 0;
      if (plain && text === copied?.markdown) text = copied.content.textBetween(0, copied.content.size, "\n", shown) || text;
      if (plain || !looksLikeMarkdown(text)) {
        const paras = text.split(/\n+/).map((line) => nodes.paragraph.create(null, line ? schema.text(line) : null));
        return new Slice(
          nodes.paragraph.create().content.append(nodes.doc.create(null, paras.length ? paras : [nodes.paragraph.create()]).content),
          1,
          1,
        );
      }
      const blocks = [];
      parsePasted(text).doc.forEach((node) =>
        blocks.push(node.type === nodes.frontmatter ? nodes.code_block.create({ lang: "yaml" }, node.content) : node),
      );
      const content = nodes.doc.create(null, blocks).content;
      return content.childCount && content.firstChild.type === nodes.paragraph && content.lastChild.type === nodes.paragraph
        ? new Slice(content, 1, 1)
        : new Slice(content, 0, 0);
    },
    handleDOMEvents: {
      // ProseMirror swallows these three; they belong to the menu bar.
      keydown: (_v, event) => event.metaKey && /^[biz]$/i.test(event.key),
      beforeinput: (v, event) => {
        if (refuseInCode(v, event)) return true;
        if (event.inputType === "historyUndo") {
          event.preventDefault();
          undo(v.state, v.dispatch);
          return true;
        }
        if (event.inputType === "historyRedo") {
          event.preventDefault();
          redo(v.state, v.dispatch);
          return true;
        }
        return false;
      },
      // Links are edited with a click and followed with Command-click.
      click: (_v, event) => {
        const a = event.target.closest?.("a");
        if (a) {
          event.preventDefault();
          const footnote = a.closest(".fr,.fnb");
          if (footnote) openFootnote(footnote);
          else if (event.metaKey || event.ctrlKey) openLink(a.dataset.href);
          return !!footnote;
        }
        return false;
      },
    },
    dispatchTransaction(tr) {
      view.updateState(view.state.apply(tr));
      if (tr.docChanged && !tr.getMeta("fromSource")) onChange();
      onSelect(tr.docChanged);
    },
  });

  // With a cursor on the page, WebKit takes time for each block it draws that
  // grows with the document: 29 seconds for 8 MB, or 1 without. See CLAUDE.md.
  const withoutCursor = (draw) => {
    const selection = getSelection();
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    selection.removeAllRanges();
    const result = draw();
    view.dom.getBoundingClientRect();
    if (view.hasFocus()) view.focus();
    else if (anchorNode?.isConnected && focusNode?.isConnected) selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    return result;
  };
  const isLong = (doc) => doc.childCount > 1000;
  const draw = (state) => (isLong(state.doc) || isLong(view.state.doc) ? withoutCursor(() => view.updateState(state)) : view.updateState(state));

  return {
    view,
    // For what draws the whole page again.
    redrawing: (change) => (isLong(view.state.doc) ? withoutCursor(change) : change()),
    // A fresh document with its own undo history. text: what it was parsed from.
    load: (doc, text) => {
      keepText(doc, text);
      draw(makeState(doc));
      onSelect(true);
    },
    // A saved state (another tab).
    show: (state) => {
      draw(state);
      let hasImage = false;
      state.doc.descendants((node) => {
        if (node.type === nodes.image) hasImage = true;
      });
      if (hasImage) view.setProps({ nodeViews: nodeViews() });
      onSelect(true);
    },
    // New content from the Markdown side, undoable on the canvas. text: what it
    // was parsed from, as a string or CodeMirror's Text.
    replace: (doc, text) => {
      keepText(doc, text);
      const step = SourceStep.between(view.state.doc, doc);
      const tr = view.state.tr.step(step).setMeta("fromSource", true);
      if (isLong(doc)) withoutCursor(() => view.dispatch(tr));
      else view.dispatch(tr);
      step.settle();
    },
    plainPaste: () => (plainAt = Date.now()),
    redraw: () => view.setProps({ nodeViews: nodeViews() }),
    run: (command) => {
      if (command !== undo && command !== redo) view.dispatch(closeHistory(view.state.tr));
      const result = command(view.state, view.dispatch, view);
      view.focus();
      return result;
    },
    // Mark a range { from, to } until hold(null).
    hold: (range) => {
      if (range || held.getState(view.state) !== DecorationSet.empty) view.dispatch(view.state.tr.setMeta(held, range));
    },
    can: (command) => command(view.state),
  };
}
