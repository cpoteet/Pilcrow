// Markdown in and out.
//
// Parsing keeps, for every top-level block, the exact source it came from.
// Writing reuses that source for every block that wasn't edited, so opening
// and saving a file never reformats it: only the blocks you change are
// rewritten, in the style the file already uses.
import { toMarkdown as mdastToMarkdown, defaultHandlers } from "mdast-util-to-markdown";
import { gfmToMarkdown } from "mdast-util-gfm";
import { frontmatterToMarkdown } from "mdast-util-frontmatter";
import { parseMdast } from "./mdast.js";
import { schema, nodes, marks } from "./schema.js";

const text = (value, markSet) => schema.text(value, markSet);
const textOrNull = (value) => (value ? text(value) : null);

// Each parsed top-level node -> { src, i, gen, items }: its source text, its
// index, the parse it belongs to, and where a list's items start in it.
const origin = new WeakMap();

// Where a parsed line of text came from: { from, to } in the source, and its
// spans, each { from, to, size, value }: a piece of source, its size in the
// document, and its text when it is nothing but text. Only kept when asked for.
// Code, raw HTML and front matter have no spans.
const layouts = new WeakMap();
export const sourceLayout = (node) => layouts.get(node);

const refKey = (node) => JSON.stringify([node.identifier, node.label, node.referenceType]);

// Parse Markdown into a document. `gen` remembers the source between blocks
// (leads), the block types, link definitions, the trailing text and the file's
// Markdown style, so serializeDoc can write it back unchanged. `starts` is where
// headings and blocks start, and `tree` what was parsed. withLayout: also keep
// what sourceLayout gives.
export function parseMarkdown(source, tree = null, withLayout = false) {
  tree ||= parseMdast(source);
  const definitions = Object.create(null);
  const collect = (node) => {
    if (node.type === "definition") {
      if (!(node.identifier in definitions)) definitions[node.identifier] = node;
    } else if (node.children) node.children.forEach(collect);
  };
  collect(tree);

  const gen = { leads: [], types: [], own: [], defs: [], n: 0, style: detectStyle(tree, source) };

  let spans = [];
  const inline = (children, markSet) =>
    children.flatMap((node) => {
      const inner = spans.length;
      const made = inlineNode(node, markSet);
      // Only the innermost pieces count.
      if (withLayout && spans.length === inner && node.position) {
        const from = node.position.start.offset;
        const to = node.position.end.offset;
        const size = made.reduce((sum, n) => sum + n.nodeSize, 0);
        spans.push({ from, to, size, value: node.type === "text" ? node.value : null });
      }
      return made;
    });
  const inlineNode = (node, markSet) => {
    const wrap = (markType, attrs) => inline(node.children, markType.create(attrs).addToSet(markSet));
    switch (node.type) {
      case "text":
        return node.value
          .split("\n")
          .flatMap((part, i) => [
            ...(i ? [nodes.soft_break.create(null, null, markSet)] : []),
            ...(part ? [text(part, markSet)] : []),
          ]);
      case "strong":
        return wrap(marks.strong);
      case "emphasis":
        return wrap(marks.em);
      case "delete":
        return wrap(marks.strike);
      case "inlineCode":
        return node.value ? [text(node.value.replace(/\n/g, " "), marks.code.create().addToSet(markSet))] : [];
      case "break":
        return [nodes.hard_break.create({ slash: source[node.position.start.offset] === "\\" }, null, markSet)];
      case "link": {
        const first = node.position ? source[node.position.start.offset] : "";
        return wrap(marks.link, { href: node.url, title: node.title, bare: first !== "[" && first !== "<" });
      }
      case "linkReference": {
        const def = definitions[node.identifier];
        return def
          ? wrap(marks.link, { href: def.url, title: def.title, ref: refKey(node) })
          : [text(source.slice(node.position.start.offset, node.position.end.offset), markSet)];
      }
      case "image":
        return [nodes.image.create({ src: node.url, alt: node.alt || "", title: node.title }, null, markSet)];
      case "imageReference": {
        const def = definitions[node.identifier];
        return [
          nodes.image.create(
            { src: def ? def.url : "", alt: node.alt || "", title: def && def.title, ref: refKey(node) },
            null,
            markSet,
          ),
        ];
      }
      case "html":
        return [nodes.html_inline.create({ value: node.value }, null, markSet)];
      case "footnoteReference":
        return [nodes.footnote_ref.create({ label: node.label || node.identifier }, null, markSet)];
      default:
        return node.children ? inline(node.children, markSet) : node.value ? [text(node.value, markSet)] : [];
    }
  };

  // A block of text, with a note of where it came from.
  const textblock = (type, attrs, node) => {
    spans = [];
    const made = type.create(attrs, node ? inline(node.children, []) : null);
    if (withLayout && node?.position) layouts.set(made, { from: node.position.start.offset, to: node.position.end.offset, spans });
    return made;
  };
  // Text that is taken as it stands: where it came from, without spans.
  const verbatim = (made, node) => {
    if (withLayout && node.position) layouts.set(made, { from: node.position.start.offset, to: node.position.end.offset, spans: null });
    return made;
  };
  const blocks = (children) => {
    const list = children.map(block).filter(Boolean);
    return list.length ? list : [nodes.paragraph.create()];
  };

  const block = (node) => {
    switch (node.type) {
      case "paragraph":
        return textblock(nodes.paragraph, null, node);
      case "heading":
        return textblock(nodes.heading, { level: node.depth }, node);
      case "thematicBreak":
        return nodes.horizontal_rule.create();
      case "blockquote":
        return nodes.blockquote.create(null, blocks(node.children));
      case "code":
        return verbatim(nodes.code_block.create({ lang: node.lang || "", meta: node.meta }, textOrNull(node.value)), node);
      case "html":
        return verbatim(nodes.html_block.create(null, textOrNull(node.value)), node);
      case "yaml":
      case "toml":
        return verbatim(nodes.frontmatter.create({ kind: node.type }, textOrNull(node.value)), node);
      case "footnoteDefinition":
        return nodes.footnote_def.create({ label: node.label || node.identifier }, blocks(node.children));
      case "list": {
        const isTight = !node.spread && !node.children.some((item) => item.spread);
        const items = node.children.map((item) =>
          nodes.list_item.create({ checked: item.checked ?? null }, blocks(item.children)),
        );
        return node.ordered
          ? nodes.ordered_list.create({ start: node.start ?? 1, tight: isTight }, items)
          : nodes.bullet_list.create({ tight: isTight }, items);
      }
      case "table": {
        const width = node.align.length;
        const raw = (cell) => source.slice(cell.position.start.offset, cell.position.end.offset).replace(/^\||(?<!\\)\|$/g, "").trim();
        return nodes.table.create(
          null,
          node.children.map((row, r) =>
            nodes.table_row.create(
              row.children.length > width ? { extra: row.children.slice(width).map(raw) } : null,
              Array.from({ length: width }, (_, c) =>
                (r ? nodes.table_cell : nodes.table_header).create(
                  { align: node.align[c] || null },
                  textblock(nodes.paragraph, null, row.children[c]),
                ),
              ),
            ),
          ),
        );
      }
      // A link definition in a quote or a list. If its block is edited, it moves
      // to the end of the file.
      case "definition":
        gen.defs.push({ src: source.slice(node.position.start.offset, node.position.end.offset), text: definitionText(node) });
        return null;
      default:
        return null;
    }
  };

  const top = [];
  let end = 0;
  for (const child of tree.children) {
    const from = child.position.start.offset;
    const to = child.position.end.offset;
    if (child.type === "definition") {
      gen.defs.push({ src: source.slice(from, to), text: source.slice(from, to) });
      continue;
    }
    const node = block(child);
    if (!node) continue;
    const items = child.type === "list" ? child.children.map((item) => item.position.start.offset - from) : null;
    origin.set(node, { src: source.slice(from, to), i: gen.n, gen, items });
    gen.own.push(ownStyle(child, source));
    gen.leads.push(source.slice(end, from));
    gen.types.push(node.type.name + (node.attrs.level || ""));
    gen.n++;
    top.push(node);
    end = to;
  }
  gen.tail = source.slice(end);
  if (!top.length || (top.length === 1 && top[0].type === nodes.frontmatter)) top.push(nodes.paragraph.create());
  return { doc: nodes.doc.create(null, top), gen, starts: findStarts(tree), tree };
}

// Where headings start in the text, for the outline, and blocks, for scrolling
// both views together: each is [offset, the blocks in it].
export function findStarts(tree) {
  const headings = [];
  const blocks = (children) =>
    (children || [])
      .filter((c) => c.type !== "definition")
      .map((c) => {
        if (c.type === "heading") headings.push(c.position.start.offset);
        const inner = /^(list|listItem|blockquote|table|footnoteDefinition)$/.test(c.type) ? blocks(c.children) : null;
        return [c.position.start.offset, c.type === "footnoteDefinition" ? null : inner];
      });
  return { blocks: blocks(tree.children), headings };
}

// Markdown pasted into another document. Its blocks keep their source, but the
// document they land in still decides the style and owns its definitions.
export function parsePasted(source) {
  const parsed = parseMarkdown(source);
  parsed.gen.pasted = true;
  return parsed;
}

// Learn the file's habits (bullet character, emphasis marker, fence, heading
// style, list indent) so new blocks are written the same way.
function detectStyle(tree, source) {
  const style = {
    bullet: "-",
    emphasis: "*",
    strong: "*",
    rule: "-",
    fence: "`",
    bulletOrdered: ".",
    setext: false,
    listItemIndent: "one",
    incrementListMarker: true,
    ruleRepetition: 3,
  };
  const seen = {};
  const firstChar = (node) => source[node.position.start.offset];
  const learn = (key, value, allowed) => {
    if (!seen[key] && allowed.includes(value)) {
      seen[key] = 1;
      style[key] = value;
    }
  };
  const visit = (node) => {
    if (node.type === "list") {
      const item = node.children[0];
      const head = source.slice(item.position.start.offset, item.position.start.offset + 12);
      if (node.ordered) {
        const m = /^\d+([.)])/.exec(head);
        if (m) learn("bulletOrdered", m[1], ".)");
        if (node.children.length > 1 && !seen.inc) {
          seen.inc = 1;
          style.incrementListMarker =
            parseInt(source.slice(node.children[1].position.start.offset)) !== (node.start ?? 1);
        }
      } else learn("bullet", head[0], "-*+");
      if (item.children[0] && !seen.ind && item.checked == null) {
        seen.ind = 1;
        if (item.children[0].position.start.column - item.position.start.column >= 4 && !node.ordered)
          style.listItemIndent = "tab";
      }
    } else if (node.type === "emphasis") learn("emphasis", firstChar(node), "*_");
    else if (node.type === "strong") learn("strong", firstChar(node), "*_");
    else if (node.type === "thematicBreak") learn("rule", firstChar(node), "-*_");
    else if (node.type === "code") learn("fence", firstChar(node), "`~");
    else if (node.type === "heading" && node.depth < 3 && !seen.setext) {
      seen.setext = 1;
      style.setext = firstChar(node) !== "#";
    }
    if (node.children) node.children.forEach(visit);
  };
  visit(tree);
  return style;
}

// What one block does its own way, whatever the rest of the file does: a list's
// marker and how far its nested blocks are indented, a divider's character,
// whether a heading is underlined, and a table's spacing and delimiter row.
function ownStyle(node, source) {
  const start = node.position.start.offset;
  if (node.type === "heading") return { setext: source[start] !== "#" };
  if (node.type === "thematicBreak") return { rule: source[start] };
  if (node.type === "table") return tableStyle(node, source.slice(start, node.position.end.offset));
  if (node.type !== "list") return null;
  const marker = node.ordered ? { bulletOrdered: /^\d+([.)])/.exec(source.slice(start, start + 12))?.[1] ?? "." } : { bullet: source[start] };
  return { ...marker, nestedIndent: nestedIndent(node) };
}

// The columns between an item's marker and the blocks after its first line.
function nestedIndent(list) {
  for (const item of list.children) {
    const later = item.children.find((child, i) => i && child.position.start.line > item.position.start.line);
    if (later) return later.position.start.column - item.position.start.column;
    for (const child of item.children) if (child.type === "list") {
      const inner = nestedIndent(child);
      if (inner) return inner;
    }
  }
  return null;
}

// Padding, lined-up pipes (some cell padded beyond the rest), and the delimiter row as written.
function tableStyle(node, src) {
  const lines = src.split("\n").map((line) => line.trim());
  const padding = !/^\|[^ \t]/.test(lines[0]);
  const spaced = lines
    .filter((_, i) => i !== 1)
    .some((line) => line.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).some((cell) => cell.length - cell.trim().length > (padding ? 2 : 0)));
  const aligned = spaced && lines.every((line) => line.length === lines[0].length);
  return {
    tableCellPadding: padding,
    tablePipeAlign: aligned,
    delimiterRow: aligned ? null : { row: lines[1], align: node.align.map((a) => a || null) },
  };
}

const definitionText = (node) => mdastToMarkdown({ type: "root", children: [node] }).trimEnd();

// Wrap children in a phrasing node, moving leading and trailing whitespace
// outside it: Markdown can't open or close emphasis next to a space.
function wrapPhrasing(type, props, children) {
  let lead = "";
  let trail = "";
  if (type !== "link") {
    const first = children[0];
    if (first && first.type === "text") {
      lead = /^\s*/.exec(first.value)[0];
      if (lead) {
        first.value = first.value.slice(lead.length);
        if (!first.value) children.splice(0, 1);
      }
    }
    if (children.length) {
      const last = children[children.length - 1];
      if (last.type === "text") {
        trail = /\s*$/.exec(last.value)[0];
        if (trail) last.value = last.value.slice(0, last.value.length - trail.length);
        if (!last.value) children.pop();
      }
    }
  }
  return [
    ...(lead ? [{ type: "text", value: lead }] : []),
    ...(children.length ? [{ type, children, ...props }] : []),
    ...(trail ? [{ type: "text", value: trail }] : []),
  ];
}

// A textblock's inline content as mdast phrasing. inTable: line breaks
// become <br> and soft breaks spaces, as table cells are one line.
function inlineToMdast(parent, inTable) {
  const items = [];
  parent.forEach((child) => items.push({ n: child, marks: [...child.marks] }));
  while (items.length && /^(hard|soft)_break$/.test(items[items.length - 1].n.type.name)) items.pop();

  const leaf = (node) => {
    switch (node.type.name) {
      case "text":
        return { type: "text", value: node.text };
      case "hard_break":
        return inTable
          ? { type: "html", value: "<br>" }
          : node.attrs.slash
            ? { type: "break" }
            : { type: "raw", value: "  \n" };
      case "soft_break":
        return { type: "text", value: inTable ? " " : "\n" };
      case "image": {
        const a = node.attrs;
        if (a.ref) {
          const [identifier, label, referenceType] = JSON.parse(a.ref);
          return { type: "imageReference", identifier, label, referenceType, alt: a.alt };
        }
        return { type: "image", url: a.src, alt: a.alt, title: a.title };
      }
      case "html_inline":
        return { type: "html", value: node.attrs.value };
      case "footnote_ref":
        return { type: "footnoteReference", identifier: node.attrs.label, label: node.attrs.label };
    }
  };

  // Group runs by their longest shared mark, outermost first.
  const group = (list) => {
    const out = [];
    for (let i = 0; i < list.length; ) {
      const { n: node, marks: markList } = list[i];
      const others = markList.filter((m) => m.type !== marks.code);
      if (!others.length) {
        out.push(markList.length && node.isText ? { type: "inlineCode", value: node.text } : leaf(node));
        i++;
        continue;
      }
      let best = others[0];
      let run = 0;
      for (const mark of others) {
        let j = i;
        while (j < list.length && list[j].marks.some((m) => m.eq(mark))) j++;
        if (j - i > run) {
          run = j - i;
          best = mark;
        }
      }
      const inner = group(
        list.slice(i, i + run).map((item) => ({ n: item.n, marks: item.marks.filter((m) => !m.eq(best)) })),
      );
      const attrs = best.attrs;
      if (best.type === marks.link) {
        const only = inner.length === 1 && inner[0].type === "text" ? inner[0].value : null;
        if (
          attrs.bare &&
          only &&
          (attrs.href === only || attrs.href === "http://" + only || attrs.href === "mailto:" + only)
        ) {
          out.push({ type: "raw", value: only });
        } else if (attrs.ref) {
          const [identifier, label, referenceType] = JSON.parse(attrs.ref);
          out.push({ type: "linkReference", identifier, label, referenceType, children: inner });
        } else out.push(...wrapPhrasing("link", { url: attrs.href, title: attrs.title }, inner));
      } else {
        out.push(...wrapPhrasing({ strong: "strong", em: "emphasis", strike: "delete" }[best.type.name], {}, inner));
      }
      i += run;
    }
    return out;
  };

  const merged = [];
  for (const node of group(items)) {
    const prev = merged[merged.length - 1];
    if (prev && prev.type === "text" && node.type === "text") prev.value += node.value;
    else merged.push(node);
  }
  const trim = (node, re) => {
    if (node && node.type === "text") node.value = node.value.replace(re, "");
  };
  trim(merged[0], /^[ \t\n]+/);
  trim(merged[merged.length - 1], /[ \t\n]+$/);
  merged.forEach((node, i) => {
    trim(node, /[ \t]+(?=\n)/g);
    if (node.type === "break") {
      trim(merged[i - 1], /[ \t]+$/);
      trim(merged[i + 1], /^[ \t]+/);
    }
  });
  return merged.filter((node) => node.type !== "text" || node.value);
}

function blockToMdast(node) {
  const children = () => {
    const out = [];
    node.forEach((child) => out.push(blockToMdast(child)));
    return out;
  };
  switch (node.type.name) {
    case "paragraph":
      return { type: "paragraph", children: inlineToMdast(node) };
    case "heading":
      return { type: "heading", depth: node.attrs.level, children: inlineToMdast(node) };
    case "horizontal_rule":
      return { type: "thematicBreak" };
    case "blockquote":
      return { type: "blockquote", children: children() };
    case "code_block":
      return {
        type: "code",
        lang: node.attrs.lang || null,
        meta: node.attrs.lang ? node.attrs.meta : null,
        value: node.textContent,
      };
    case "html_block":
      return { type: "html", value: node.textContent };
    case "frontmatter":
      return { type: node.attrs.kind, value: node.textContent };
    case "footnote_def":
      return { type: "footnoteDefinition", identifier: node.attrs.label, label: node.attrs.label, children: children() };
    case "bullet_list":
    case "ordered_list": {
      const spread = !node.attrs.tight;
      const items = [];
      node.forEach((item) => {
        const content = [];
        item.forEach((child) => content.push(blockToMdast(child)));
        // An empty item is written as a bare marker.
        if (
          content.length === 1 &&
          content[0].type === "paragraph" &&
          !content[0].children.length &&
          item.attrs.checked == null
        )
          content.pop();
        items.push({ type: "listItem", spread, checked: item.attrs.checked, children: content });
      });
      return {
        type: "list",
        ordered: node.type === nodes.ordered_list,
        start: node.attrs.start,
        spread,
        children: items,
      };
    }
    case "table": {
      const rows = [];
      const extras = [];
      let width = 0;
      const align = [];
      node.forEach((row, _, r) => {
        const cells = [];
        row.forEach((cell) => {
          if (!r) for (let k = 0; k < cell.attrs.colspan; k++) align.push(cell.attrs.align);
          cells.push({ type: "tableCell", children: inlineToMdast(cell.firstChild || cell, true) });
          for (let k = 1; k < cell.attrs.colspan; k++) cells.push({ type: "tableCell", children: [] });
        });
        // A header can't hide cells, so a row that became one shows them.
        if (!r && row.attrs.extra)
          for (const value of row.attrs.extra) {
            cells.push({ type: "tableCell", children: [{ type: "raw", value }] });
            align.push(null);
          }
        width = Math.max(width, cells.length);
        rows.push({ type: "tableRow", children: cells });
        extras.push(r ? row.attrs.extra : null);
      });
      rows.forEach((row) => {
        while (row.children.length < width) row.children.push({ type: "tableCell", children: [] });
      });
      return { type: "table", align: align.map((a) => a || null), children: rows, extras };
    }
  }
  return { type: "paragraph", children: [] };
}

// Write a list of block nodes as fresh Markdown in the given style.
export function blocksToMarkdown(blockNodes, style) {
  const tree = { type: "root", children: blockNodes.map(blockToMdast) };
  const md = mdastToMarkdown(tree, {
    ...style,
    fences: true,
    extensions: extensionsFor(style),
    handlers: {
      raw: (node) => node.value,
      text: readableText,
      paragraph: readableLine(writeParagraph),
      heading: readableLine(defaultHandlers.heading),
      listItem: listItemIndented,
      table: tableWithExtras(style),
    },
  }).replace(/\n$/, "");
  const delimiter = style.delimiterRow;
  const table = tree.children.length === 1 && tree.children[0].type === "table" ? tree.children[0] : null;
  if (!delimiter || !table || delimiter.align.join() !== table.align.join()) return md;
  return md.replace(/\n.*/, "\n" + delimiter.row);
}

// A list item whose nested blocks take style.nestedIndent, where valid, not its marker's width.
function listItemIndented(node, parent, state, info) {
  const written = defaultHandlers.listItem(node, parent, state, info);
  const want = state.options.nestedIndent;
  const first = /^(\S+ *)/.exec(written)?.[1].length;
  // Code that opens on the marker's line would take the extra spaces as text.
  if (!want || !first || want <= first || want > first + 3 || node.children[0]?.type === "code") return written;
  return written.replace(/\n(?=[^\n])/g, "\n" + " ".repeat(want - first));
}

// A table, with each row's hidden cells put back after the ones it shows.
const tableWithExtras = (style) => {
  const write = extensionsFor(style)[0].extensions.map((e) => e.handlers?.table).find(Boolean);
  return (node, parent, state, info) => {
    const lines = write(node, parent, state, info).split("\n");
    // The delimiter row is the second line.
    node.extras?.forEach((cells, r) => {
      if (cells) lines[r ? r + 1 : 0] += cells.map((cell) => (style.tableCellPadding === false ? `${cell}|` : ` ${cell} |`)).join("");
    });
    return lines.join("\n");
  };
};

// GitHub's extension takes a table's spacing when it is made.
const extensions = new Map();
const extensionsFor = (style) => {
  const key = `${style.tableCellPadding !== false} ${style.tablePipeAlign !== false}`;
  if (!extensions.has(key))
    extensions.set(key, [
      gfmToMarkdown({ tableCellPadding: style.tableCellPadding !== false, tablePipeAlign: style.tablePipeAlign !== false }),
      frontmatterToMarkdown(["yaml", "toml"]),
    ]);
  return extensions.get(key);
};

// A wiki link can hold other formatting, and is then more than one piece of
// text. Escaped backticks and code come first, so that they are passed over.
const toMarkdownExtensions = extensionsFor({});
// GitHub's extension writes a task's checkbox along with its paragraph.
const writeParagraph = toMarkdownExtensions[0].extensions.map((e) => e.handlers?.paragraph).find(Boolean);
const readableLine = (write) => (node, parent, state, info) =>
  write(node, parent, state, info).replace(
    /\\`|(`+)(?:[^`]|(?!\1(?!`))`)*\1(?!`)|\\\[\\?\[([^[\]\n]+)\]\]/g,
    (all, _ticks, link) => (link ? `[[${link}]]` : all),
  );

// Text, keeping GitHub alerts and wiki links readable rather than escaped.
function readableText(node, parent, state, info) {
  const out = defaultHandlers.text(node, parent, state, info).replace(/\\\[\\?\[([^[\]\n]+)\]\]/g, "[[$1]]");
  return state.stack.includes("blockquote") && parent?.type === "paragraph" && parent.children[0] === node
    ? out.replace(/^\\\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i, "[!$1]")
    : out;
}

const typeKey = (node) => node.type.name + (node.attrs.level || "");
const isList = (name) => name === "bullet_list" || name === "ordered_list";

// Two lists of the same kind next to each other would merge into one, so the
// second switches to the other marker. items: where each item starts, for a list
// as it stands in the source; a list written fresh starts them all at the edge.
function swapMarker(src, name, items) {
  const swap = (s) =>
    name === "bullet_list"
      ? s.replace(/^[-*+]/, (m) => (m === "*" ? "-" : "*"))
      : s.replace(/^(\d+)([.)])/, (_, num, d) => num + (d === "." ? ")" : "."));
  items ??= [...src.matchAll(name === "bullet_list" ? /^[-*+](?=[ \t]|$)/gm : /^\d+[.)](?=[ \t]|$)/gm)].map((m) => m.index);
  return items.map((at, i) => swap(src.slice(at, items[i + 1]))).join("");
}
const markerOf = (src, name) => (name === "bullet_list" ? src[0] : (/^\d+([.)])/.exec(src) || [])[1]);

// The document as Markdown. Blocks that are unchanged since parsing are
// copied from the source with the whitespace that preceded them. With reuse
// false, everything is written fresh. places: filled with where each top-level
// block's Markdown starts, by its index; blocks written together share one.
export function serializeDoc(doc, gen, reuse = true, places = null) {
  const parts = [];
  const top = [];
  const topIndex = [];
  const known = (node) => (reuse && node && origin.get(node)) || null;
  doc.forEach((node, _, index) => {
    // An empty paragraph isn't written, unless the file has one: "[]()" shows nothing.
    if (node.type !== nodes.paragraph || node.content.size || known(node)) {
      top.push(node);
      topIndex.push(index);
    }
  });

  // After an undo the blocks can belong to an earlier parse than gen.
  const own = top.map(known).find((o) => o && !o.gen.pasted);
  if (own) gen = own.gen;
  // A divider on the first line and another --- below it would be front matter.
  const opensWithRule = top[0]?.type === nodes.horizontal_rule;
  const style = opensWithRule && known(top[0])?.src.startsWith("---") ? { ...gen.style, rule: "*" } : gen.style;

  for (let i = 0; i < top.length; ) {
    const o = known(top[i]);
    if (o) {
      const prev = i && known(top[i - 1]);
      parts.push({
        t: top[i].type.name,
        s: o.src,
        items: o.items,
        rec: true,
        n: [i, i + 1],
        lead:
          i === 0
            ? o.i === 0
              ? o.gen.leads[0]
              : ""
            : prev && prev.gen === o.gen && prev.i + 1 === o.i
              ? o.gen.leads[o.i]
              : null,
      });
      i++;
      continue;
    }
    // A run of new or edited blocks, between known ones.
    let j = i;
    while (j < top.length && !known(top[j])) j++;
    const before = i ? known(top[i - 1]) : null;
    const after = known(top[j]);
    const from = before ? before.i + 1 : 0;
    const to = after ? after.i : gen.n;
    if (
      reuse &&
      (before ? before.gen === gen : i === 0) &&
      (after ? after.gen === gen : j === top.length) &&
      to - from === j - i
    ) {
      // Edited in place: each block takes the slot of the one it replaced.
      for (let k = i; k < j; k++) {
        const slot = from + k - i;
        const same = typeKey(top[k]) === gen.types[slot];
        parts.push({
          t: top[k].type.name,
          s: blocksToMarkdown([top[k]], same ? { ...style, ...gen.own[slot] } : style),
          lead: same ? gen.leads[slot] : k ? null : "",
          slot: same ? slot : -1,
          n: [k, k + 1],
        });
      }
      if (after && parts[parts.length - 1].slot >= 0) {
        parts.push({ t: top[j].type.name, s: after.src, items: after.items, rec: true, lead: gen.leads[after.i], n: [j, j + 1] });
        j++;
      }
    } else {
      parts.push({
        t: top[i].type.name,
        t2: top[j - 1].type.name,
        s: blocksToMarkdown(top.slice(i, j), style),
        lead: i ? null : "",
        n: [i, j],
      });
    }
    i = j;
  }

  let out = "";
  parts.forEach((part, k) => {
    const prev = parts[k - 1];
    if (
      prev &&
      part.lead === null &&
      isList(part.t) &&
      (prev.t2 || prev.t) === part.t &&
      markerOf(prev.s, part.t) === markerOf(part.s, part.t)
    )
      part.s = swapMarker(part.s, part.t, part.items);
    let lead = part.lead ?? "\n\n";
    if (prev && !part.rec && !/\n/.test(lead)) lead = "\n\n";
    // The first line stands after the lead's indent, so the others take it too.
    // Raw HTML has kept its own.
    const indent = /(?:^|\n)([ \t]+)$/.exec(lead)?.[1];
    if (indent && !part.rec && part.t !== "html_block") part.s = part.s.replace(/\n(?=[^\n])/g, "\n" + indent);
    if (places) for (let m = part.n[0]; m < part.n[1]; m++) places[topIndex[m]] = out.length + lead.length;
    out += lead + part.s;
  });

  const last = top.length ? known(top[top.length - 1]) : null;
  if (last && last.i === last.gen.n - 1) out += last.gen.tail;
  else if (out) out += (/\n+$/.exec(gen.tail) || [gen.n && reuse ? "" : "\n"])[0];

  // Link definitions that no kept block carries any more go at the end.
  const pasted = top.map(known).filter((o) => o && o.gen !== gen);
  const all = [gen, ...pasted.map((o) => o.gen)].flatMap((g) => g.defs);
  const defs = [...new Set(all.filter((d) => !out.includes(d.src)).map((d) => d.text))];
  if (reuse && defs.length) out = out.replace(/\n*$/, "\n\n") + defs.join("\n") + "\n";
  if (opensWithRule && /^---[ \t]*\n(?:[^]*\n)?---[ \t]*(?:\n|$)/.test(out)) out = "***" + out.slice(3);
  return out;
}

// Copied canvas content as Markdown, for the plain-text clipboard.
export function sliceToMarkdown(fragment, style) {
  const blocks = [];
  let run = [];
  const flush = () => {
    if (run.length) {
      blocks.push(nodes.paragraph.create(null, run));
      run = [];
    }
  };
  const add = (node) => {
    if (node.isInline) run.push(node);
    else {
      flush();
      if (node.type === nodes.list_item) blocks.push(nodes.bullet_list.create(null, node));
      else if (node.type === nodes.table_row || /table_(cell|header)/.test(node.type.name)) node.forEach(add);
      else blocks.push(node);
    }
  };
  fragment.forEach(add);
  flush();
  return blocksToMarkdown(blocks, style);
}

// Does pasted plain text look like Markdown worth parsing?
export const looksLikeMarkdown = (s) =>
  /(^|\n)\s{0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s?|```|~~~|\|.+\||\[.+\]:)|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|`[^`]+`|\n\s*\n/.test(
    s,
  );
