// The document model: every Markdown construct Pilcrow can show on the canvas.
import { Schema } from "prosemirror-model";
import { tableNodes } from "prosemirror-tables";

// Only web and mail links are ever handed to the page as a real href.
export const safeHref = (href) => (/^(https?:|mailto:)/i.test(href) ? href : null);

// Inline HTML that is nothing but a line break shows as one.
export const BR_TAG = /^<br\s*\/?>$/i;

const tables = tableNodes({
  tableGroup: "block",
  cellContent: "paragraph",
  cellAttributes: {
    align: {
      default: null,
      getFromDOM: (dom) => dom.style.textAlign || dom.getAttribute("align") || null,
      setDOMAttr: (value, attrs) => {
        if (value) attrs.style = (attrs.style || "") + `text-align:${value};`;
      },
    },
  },
});

// Cells past the header's, which GitHub doesn't show: their Markdown, kept for writing.
tables.table_row = {
  ...tables.table_row,
  attrs: { extra: { default: null } },
  parseDOM: [{ tag: "tr", getAttrs: (dom) => ({ extra: extraCells(dom.getAttribute("data-extra")) }) }],
  toDOM: (node) => ["tr", node.attrs.extra ? { "data-extra": JSON.stringify(node.attrs.extra) } : {}, 0],
};

// The extra cells a copied row carries, if they are what Pilcrow wrote.
function extraCells(json) {
  try {
    const cells = JSON.parse(json);
    return Array.isArray(cells) && cells.length && cells.every((cell) => typeof cell === "string") ? cells : null;
  } catch {
    return null;
  }
}

const tight = { tight: { default: true } };
// Pilcrow's own copies say so; elsewhere, items without paragraphs are.
const isTight = (list) => list.classList.contains("tight") || !list.querySelector(":scope>li>p");

export const schema = new Schema({
  nodes: {
    doc: { content: "frontmatter? block+" },

    paragraph: {
      content: "inline*",
      group: "block",
      parseDOM: [{ tag: "p" }],
      toDOM: () => ["p", 0],
    },

    heading: {
      attrs: { level: { default: 1 } },
      content: "inline*",
      group: "block",
      defining: true,
      parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: "h" + level, attrs: { level } })),
      toDOM: (node) => ["h" + node.attrs.level, 0],
    },

    blockquote: {
      content: "block+",
      group: "block",
      defining: true,
      parseDOM: [{ tag: "blockquote" }],
      toDOM: () => ["blockquote", 0],
    },

    horizontal_rule: {
      group: "block",
      parseDOM: [{ tag: "hr" }],
      toDOM: () => ["div", { class: "rule" }, ["hr"]],
    },

    code_block: {
      attrs: { lang: { default: "" }, meta: { default: null } },
      content: "text*",
      marks: "",
      group: "block",
      code: true,
      defining: true,
      parseDOM: [
        {
          tag: "pre",
          preserveWhitespace: "full",
          getAttrs: (dom) => ({
            lang:
              (/language-([\w+#-]+)/.exec((dom.querySelector("code") || dom).className) || [])[1] ||
              dom.getAttribute("data-lang") ||
              "",
          }),
        },
      ],
      toDOM: (node) => ["pre", { "data-lang": node.attrs.lang }, ["code", 0]],
    },

    // Raw HTML blocks are kept verbatim and edited as text.
    html_block: {
      content: "text*",
      marks: "",
      group: "block",
      code: true,
      defining: true,
      parseDOM: [{ tag: "pre[data-html]", preserveWhitespace: "full", priority: 60 }],
      toDOM: () => ["pre", { "data-html": "", class: "rawblock", "data-label": "HTML" }, ["code", 0]],
    },

    frontmatter: {
      attrs: { kind: { default: "yaml" } },
      content: "text*",
      marks: "",
      code: true,
      defining: true,
      isolating: true,
      parseDOM: [
        {
          tag: "pre.front",
          preserveWhitespace: "full",
          priority: 60,
          contentElement: "code",
          getAttrs: (dom) => ({ kind: dom.getAttribute("data-kind") === "toml" ? "toml" : "yaml" }),
        },
      ],
      toDOM: (node) => ["pre", { class: "rawblock front", "data-label": "Front matter", "data-kind": node.attrs.kind }, ["code", 0]],
    },

    bullet_list: {
      attrs: tight,
      content: "list_item+",
      group: "block",
      parseDOM: [{ tag: "ul", getAttrs: (dom) => ({ tight: isTight(dom) }) }],
      toDOM: (node) => ["ul", { class: node.attrs.tight ? "tight" : null }, 0],
    },

    ordered_list: {
      attrs: { start: { default: 1 }, ...tight },
      content: "list_item+",
      group: "block",
      parseDOM: [
        {
          tag: "ol",
          getAttrs: (dom) => ({
            start: dom.hasAttribute("start") ? +dom.getAttribute("start") : 1,
            tight: isTight(dom),
          }),
        },
      ],
      toDOM: (node) => [
        "ol",
        { start: node.attrs.start === 1 ? null : node.attrs.start, class: node.attrs.tight ? "tight" : null },
        0,
      ],
    },

    // checked is null for an ordinary item, true or false for a task.
    list_item: {
      attrs: { checked: { default: null } },
      content: "block+",
      defining: true,
      parseDOM: [
        {
          tag: "li",
          getAttrs: (dom) => {
            const box = dom.querySelector(
              ":scope>input[type=checkbox],:scope>label>input[type=checkbox],:scope>p>input[type=checkbox]",
            );
            return {
              checked: dom.hasAttribute("data-checked")
                ? dom.getAttribute("data-checked") === "true"
                : box
                  ? box.checked
                  : null,
            };
          },
        },
      ],
      toDOM: (node) => ["li", node.attrs.checked == null ? {} : { "data-checked": String(node.attrs.checked) }, 0],
    },

    footnote_def: {
      attrs: { label: { default: "1" } },
      content: "block+",
      group: "block",
      defining: true,
      isolating: true,
      parseDOM: [
        { tag: "div[data-fn]", contentElement: ":scope>div", getAttrs: (dom) => ({ label: dom.getAttribute("data-fn") }) },
        { tag: ".fnb", ignore: true, priority: 60 },
      ],
      toDOM: (node) => [
        "div",
        { class: "fn", "data-fn": node.attrs.label },
        ["span", { class: "fnl", contenteditable: "false" }, node.attrs.label],
        ["div", 0],
      ],
    },

    ...tables,

    text: { group: "inline" },

    // slash: written as a backslash break rather than two trailing spaces.
    hard_break: {
      linebreakReplacement: true,
      attrs: { slash: { default: true } },
      inline: true,
      group: "inline",
      selectable: false,
      leafText: () => "\n",
      parseDOM: [{ tag: "br", getAttrs: (dom) => ({ slash: !dom.hasAttribute("data-spaces") }) }],
      toDOM: (node) => ["br", node.attrs.slash ? {} : { "data-spaces": "" }],
    },

    // A line break inside a paragraph in the source, shown as a space.
    soft_break: {
      inline: true,
      group: "inline",
      selectable: false,
      leafText: () => " ",
      parseDOM: [{ tag: "span[data-sb]" }],
      toDOM: () => ["span", { "data-sb": "" }, " "],
    },

    image: {
      attrs: { src: { default: "" }, alt: { default: "" }, title: { default: null }, ref: { default: null } },
      inline: true,
      group: "inline",
      draggable: true,
      parseDOM: [
        {
          tag: "img[src]",
          getAttrs: (dom) => ({
            src: dom.getAttribute("data-src") || dom.getAttribute("src"),
            alt: dom.getAttribute("alt") || "",
            title: dom.getAttribute("title"),
          }),
        },
      ],
      toDOM: (node) => [
        "img",
        { src: node.attrs.src, "data-src": node.attrs.src, alt: node.attrs.alt, title: node.attrs.title },
      ],
    },

    html_inline: {
      attrs: { value: {} },
      inline: true,
      group: "inline",
      leafText: (node) => (BR_TAG.test(node.attrs.value) ? "\n" : ""),
      parseDOM: [{ tag: "code[data-hi]", getAttrs: (dom) => ({ value: dom.getAttribute("data-hi") }), priority: 60 }],
      toDOM: (node) =>
        BR_TAG.test(node.attrs.value)
          ? ["br", { class: "hbr" }]
          : ["code", { class: "hi", "data-hi": node.attrs.value }, node.attrs.value],
    },

    footnote_ref: {
      attrs: { label: { default: "1" } },
      inline: true,
      group: "inline",
      parseDOM: [{ tag: "sup[data-fr]", getAttrs: (dom) => ({ label: dom.getAttribute("data-fr") }) }],
      toDOM: (node) => ["sup", { class: "fr", "data-fr": node.attrs.label }, node.attrs.label],
    },
  },

  marks: {
    // ref: a reference-style link's [identifier, label, referenceType], as JSON.
    // bare: written as an autolink in the source.
    link: {
      attrs: { href: {}, title: { default: null }, ref: { default: null }, bare: { default: false } },
      inclusive: false,
      parseDOM: [
        {
          tag: "a[href],a[data-href]",
          getAttrs: (dom) => ({
            href: dom.getAttribute("data-href") || dom.getAttribute("href"),
            title: dom.getAttribute("title"),
          }),
        },
      ],
      toDOM: (mark) => [
        "a",
        { href: safeHref(mark.attrs.href), "data-href": mark.attrs.href, title: mark.attrs.title, rel: "noopener noreferrer" },
        0,
      ],
    },
    strong: {
      parseDOM: [
        { tag: "strong" },
        { tag: "b", getAttrs: (dom) => dom.style.fontWeight !== "normal" && null },
        { style: "font-weight", getAttrs: (value) => /^(bold(er)?|[6-9]\d\d)$/.test(value) && null },
      ],
      toDOM: () => ["strong", 0],
    },
    em: {
      parseDOM: [{ tag: "em" }, { tag: "i" }, { style: "font-style=italic" }],
      toDOM: () => ["em", 0],
    },
    strike: {
      parseDOM: [{ tag: "del" }, { tag: "s" }, { tag: "strike" }, { style: "text-decoration=line-through" }],
      toDOM: () => ["del", 0],
    },
    code: {
      parseDOM: [{ tag: "code" }],
      toDOM: () => ["code", 0],
    },
  },
});

export const nodes = schema.nodes;
export const marks = schema.marks;
