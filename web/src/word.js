// The document as a Word file (.docx), in Word's own styles, lists, footnotes
// and links, so that it can be worked on there.
//
// Loaded when it is used. It is built on its own, so anything it imported would
// be there twice.

const xml = (s) =>
  String(s)
    // Characters XML can't hold. Word refuses a file with even one of them.
    .replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NAMESPACES =
  `${W} xmlns:r="${OFFICE}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"` +
  ' xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" mc:Ignorable="w14"';
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006";

const CODE_FONT = "Consolas";
const FONTS = { sans: "Calibri", serif: "Cambria", mono: CODE_FONT };
const fonts = (name) => `<w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:cs="${name}"/>`;

// A little room, for where Word leaves none.
const SPACER = '<w:p><w:pPr><w:pStyle w:val="AfterTable"/></w:pPr></w:p>';

// Sizes are in twentieths of a point, as Word has them.
const PAPER = { letter: [12240, 15840], a4: [11906, 16838] };
const MARGIN = 1440;
const STEP = 360;
const LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const listIndent = (level) => STEP * (level + 2);

function styles(font) {
  const style = (type, id, name, body, extra = "") => `<w:style w:type="${type}" ${extra}w:styleId="${id}"><w:name w:val="${name}"/>${body}</w:style>`;
  const paragraph = (id, name, pPr, rPr = "", next = "") =>
    style("paragraph", id, name, `<w:basedOn w:val="Normal"/>${next}<w:qFormat/><w:pPr>${pPr}</w:pPr>${rPr && `<w:rPr>${rPr}</w:rPr>`}`);
  const heading = (size, i) =>
    paragraph(
      "Heading" + (i + 1),
      "heading " + (i + 1),
      `<w:keepNext/><w:keepLines/><w:spacing w:before="${i < 2 ? 360 : 280}" w:after="${i < 2 ? 120 : 80}" w:line="240" w:lineRule="auto"/><w:outlineLvl w:val="${i}"/>`,
      `<w:b/><w:bCs/>${i === 5 ? '<w:color w:val="595959"/>' : ""}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`,
      '<w:next w:val="Normal"/>',
    );
  const line = (side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`;
  return (
    `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>${fonts(FONTS[font] || FONTS.sans)}<w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault>` +
    '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="271" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    style("paragraph", "Normal", "Normal", "<w:qFormat/>", 'w:default="1" ') +
    style("character", "DefaultParagraphFont", "Default Paragraph Font", "<w:semiHidden/>", 'w:default="1" ') +
    style(
      "table",
      "TableNormal",
      "Normal Table",
      '<w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr>',
      'w:default="1" ',
    ) +
    [40, 32, 27, 24, 22, 22].map(heading).join("") +
    paragraph("ListParagraph", "List Paragraph", "<w:contextualSpacing/>") +
    paragraph("Quote", "Quote", '<w:pBdr><w:left w:val="single" w:sz="18" w:space="12" w:color="D0D0D0"/></w:pBdr><w:ind w:left="360"/>', '<w:color w:val="595959"/>') +
    paragraph("CodeBlock", "Code Block", '<w:shd w:val="clear" w:color="auto" w:fill="F3F3F3"/><w:spacing w:line="252" w:lineRule="auto"/>', `${fonts(CODE_FONT)}<w:noProof/><w:sz w:val="19"/><w:szCs w:val="19"/>`) +
    paragraph("Divider", "Divider", '<w:pBdr><w:bottom w:val="single" w:sz="8" w:space="1" w:color="BFBFBF"/></w:pBdr><w:spacing w:before="120" w:after="280"/>') +
    paragraph("TableText", "Table Text", '<w:spacing w:before="40" w:after="40" w:line="252" w:lineRule="auto"/>') +
    // Word joins tables that touch, and leaves no room below one.
    paragraph("AfterTable", "After Table", '<w:spacing w:after="0" w:line="200" w:lineRule="exact"/>') +
    paragraph("FootnoteText", "footnote text", '<w:spacing w:after="40" w:line="240" w:lineRule="auto"/>', '<w:sz w:val="19"/><w:szCs w:val="19"/>') +
    style("character", "FootnoteReference", "footnote reference", '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>') +
    style("character", "InlineCode", "Inline Code", `<w:qFormat/><w:rPr>${fonts(CODE_FONT)}<w:noProof/><w:shd w:val="clear" w:color="auto" w:fill="F3F3F3"/></w:rPr>`) +
    style("character", "Hyperlink", "Hyperlink", '<w:rPr><w:color w:val="2843C6"/><w:u w:val="single"/></w:rPr>') +
    style(
      "table",
      "TableGrid",
      "Table Grid",
      `<w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(line).join("")}</w:tblBorders></w:tblPr>`,
    ) +
    "</w:styles>"
  );
}

// Bullets are list 1. Each numbered list is one of its own, with its own start.
function numbering(numbered) {
  const levels = (kind, text) =>
    LEVELS.map(
      (i) =>
        `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${kind}"/><w:lvlText w:val="${text(i)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${listIndent(i)}" w:hanging="${STEP}"/></w:pPr></w:lvl>`,
    ).join("");
  return (
    `${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels("bullet", (i) => "•◦▪"[i % 3])}</w:abstractNum>` +
    `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels("decimal", (i) => `%${i + 1}.`)}</w:abstractNum>` +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
    numbered
      .map(({ level, start }, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${start}"/></w:lvlOverride></w:num>`)
      .join("") +
    "</w:numbering>"
  );
}

// An address Word accepts: anything not allowed in one is escaped.
const target = (href) =>
  href.replace(/%(?![\da-f]{2})/gi, "%25").replace(/[^\w\-.~:/?#[\]@!$&'()*+,;=%]/gu, (c) => {
    try {
      return encodeURIComponent(c);
    } catch {
      return "";
    }
  });

// The part after "#" that other Markdown apps give a heading.
const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

// No room between this paragraph and the next one of its style.
const CLOSE_UP = '<w:contextualSpacing w:val="1"/>';

const linkOf = (node) => node.marks.find((m) => m.type.name === "link");

// doc: the canvas document. font: sans, serif or mono. paper: letter or a4.
// picture(src) resolves to { bytes, type, width, height }, and
// link(href) to the address to use; either may give null.
export async function toWord(doc, { title, font, paper, picture, link }) {
  // What has to be fetched, and what refers to what, before any of it is written.
  const pictures = new Map();
  const links = new Map();
  const notes = new Map();
  const uses = new Map();
  const headings = new Map();
  const bookmarks = new Map();
  doc.descendants((node) => {
    const kind = node.type.name;
    if (kind === "image") pictures.set(node.attrs.src, null);
    if (kind === "footnote_def" && !notes.has(noteKey(node))) notes.set(noteKey(node), node);
    if (kind === "heading") {
      const base = slug(node.textContent);
      let name = base;
      for (let i = 1; headings.has(name); i++) name = `${base}-${i}`;
      headings.set(name, node);
    }
    const href = node.isInline && linkOf(node)?.attrs.href;
    if (href) links.set(href, null);
  });
  // Word has no footnotes within footnotes, so only those in the text count.
  const countUses = (node) => {
    if (node.type.name === "footnote_ref" && notes.has(noteKey(node))) uses.set(noteKey(node), (uses.get(noteKey(node)) || 0) + 1);
    if (node.type.name !== "footnote_def") node.forEach(countUses);
  };
  countUses(doc);
  // A few at a time: web addresses can be slow, and large pictures take a lot of memory.
  const waiting = [...pictures.keys()];
  const fetchNext = async () => {
    while (waiting.length) {
      const src = waiting.shift();
      pictures.set(src, await picture(src));
    }
  };
  await Promise.all([1, 2, 3, 4].map(fetchNext));
  for (const href of links.keys()) {
    if (href[0] !== "#") {
      const address = await link(href);
      links.set(href, address && { address: target(address) });
      continue;
    }
    let name = href.slice(1);
    try {
      name = decodeURIComponent(name);
    } catch {}
    const heading = headings.get(name.toLowerCase());
    if (!heading) continue;
    if (!bookmarks.has(heading)) bookmarks.set(heading, "_Heading" + (bookmarks.size + 1));
    links.set(href, { anchor: bookmarks.get(heading) });
  }

  const media = new Map();
  const numbered = [];
  const footnotes = [];
  let ids = 0;

  // A part of the file that has text, with the links and pictures it uses.
  const part = () => {
    const relations = new Map();
    const relate = (type, to, external) => {
      const key = type + " " + to;
      if (!relations.has(key)) relations.set(key, { id: "rId" + (100 + relations.size), type, to, external });
      return relations.get(key).id;
    };
    return { relations, relate };
  };
  const body = part();
  const noteText = part();

  const run = (text, props = "") => {
    const pieces = text.split(/([\n\t])/).map((s) => (s === "\n" ? "<w:br/>" : s === "\t" ? "<w:tab/>" : s && `<w:t xml:space="preserve">${xml(s)}</w:t>`));
    return text && `<w:r>${props && `<w:rPr>${props}</w:rPr>`}${pieces.join("")}</w:r>`;
  };

  function drawing(node, at, bold) {
    const { src, alt } = node.attrs;
    const found = pictures.get(src);
    if (!found) {
      const words = alt || src;
      if (linkOf(node) || !/^https?:/i.test(src)) return run(words, look(node, bold));
      return hyperlink(at, { address: target(src) }, run(words, '<w:rStyle w:val="Hyperlink"/>'));
    }
    if (!media.has(src)) media.set(src, { name: `image${media.size + 1}.${found.type}`, ...found });
    // A pixel is 9525 of Word's units for pictures, and a twentieth of a point 635.
    const most = Math.min(1, (at.width * 635) / (found.width * 9525), (9.5 * 914400 * 0.9) / (found.height * 9525));
    const [cx, cy] = [found.width, found.height].map((n) => Math.max(1, Math.round(n * 9525 * most)));
    const id = ++ids;
    const embed = at.part.relate("image", "media/" + media.get(src).name);
    return (
      `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${xml(alt)}"/>` +
      `<a:graphic xmlns:a="${DRAWING}/main"><a:graphicData uri="${DRAWING}/picture"><pic:pic xmlns:pic="${DRAWING}/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${embed}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
    );
  }

  const hyperlink = (at, to, inner) =>
    `<w:hyperlink ${to.anchor ? `w:anchor="${to.anchor}"` : `r:id="${at.part.relate("hyperlink", to.address, true)}"`}>${inner}</w:hyperlink>`;

  const look = (node, bold) => {
    const on = new Set(node.marks.map((m) => m.type.name));
    const linked = on.has("link") && links.get(linkOf(node).attrs.href);
    return (
      (linked ? '<w:rStyle w:val="Hyperlink"/>' : on.has("code") ? '<w:rStyle w:val="InlineCode"/>' : "") +
      (linked && on.has("code") ? fonts(CODE_FONT) : "") +
      (bold || on.has("strong") ? "<w:b/><w:bCs/>" : "") +
      (on.has("em") ? "<w:i/><w:iCs/>" : "") +
      (on.has("strike") ? "<w:strike/>" : "")
    );
  };

  function footnoteMark(node, at) {
    const key = noteKey(node);
    if (at.part !== body || !notes.has(key)) return run(node.attrs.label, '<w:vertAlign w:val="superscript"/>');
    let id = footnotes.indexOf(key) + 1;
    // A second mark for the same note is a reference to the first.
    if (id) return `<w:fldSimple w:instr=" NOTEREF _Note${id} \\f \\h ">${run(String(id), '<w:rStyle w:val="FootnoteReference"/>')}</w:fldSimple>`;
    id = footnotes.push(key);
    const mark = `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
    return uses.get(key) > 1 ? bookmark("_Note" + id, mark) : mark;
  }

  const bookmark = (name, inner) => {
    const id = ++ids;
    return `<w:bookmarkStart w:id="${id}" w:name="${name}"/>${inner}<w:bookmarkEnd w:id="${id}"/>`;
  };

  function inline(parent, at, bold) {
    let out = "";
    let open = null;
    let inner = "";
    const close = () => {
      if (open) out += hyperlink(at, links.get(open.attrs.href), inner);
      open = null;
      inner = "";
    };
    parent.forEach((node) => {
      const mark = linkOf(node);
      const linked = mark && links.get(mark.attrs.href) ? mark : null;
      if (open && !(linked && open.eq(linked))) close();
      const made = inlineNode(node, at, bold);
      if (linked) {
        open = linked;
        inner += made;
      } else out += made;
    });
    close();
    return out;
  }

  function inlineNode(node, at, bold) {
    switch (node.type.name) {
      case "text":
        return run(node.text, look(node, bold));
      case "hard_break":
        return "<w:r><w:br/></w:r>";
      case "soft_break":
        return run(" ", look(node, bold));
      case "image":
        return drawing(node, at, bold);
      case "footnote_ref":
        return footnoteMark(node, at);
      case "html_inline":
        return /^<br\s*\/?>$/i.test(node.attrs.value) ? "<w:r><w:br/></w:r>" : run(node.attrs.value, '<w:rStyle w:val="InlineCode"/>');
      default:
        return run(node.textContent);
    }
  }

  // at: where a block goes. left: its indent; width: the room it has; style:
  // what plain paragraphs are; item: the list item it starts, until it is used.
  function paragraph(content, at, style, align) {
    const item = at.item;
    at.item = null;
    const box = item && item.checked !== null;
    // A task in a numbered list keeps its number, or the next one would take it.
    const counted = item && (!box || item.list > 1);
    const indented = at.left && `<w:ind w:left="${at.left}"${item ? ` w:hanging="${STEP}"` : ""}/>`;
    const props =
      (style ? `<w:pStyle w:val="${style}"/>` : "") +
      (counted ? `<w:numPr><w:ilvl w:val="${item.level}"/><w:numId w:val="${item.list}"/></w:numPr>` : "") +
      (indented || "") +
      (at.listed && style !== "CodeBlock" ? (at.tight ? CLOSE_UP : '<w:contextualSpacing w:val="0"/>') : "") +
      (align === "center" || align === "right" ? `<w:jc w:val="${align}"/>` : "");
    return `<w:p>${props && `<w:pPr>${props}</w:pPr>`}${box ? checkbox(item.checked) + (counted ? run(" ") : "<w:r><w:tab/></w:r>") : ""}${content}</w:p>`;
  }

  // One that can be ticked in Word.
  const checkbox = (checked) =>
    `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${+checked}"/><w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/></w14:checkbox></w:sdtPr>` +
    `<w:sdtContent><w:r><w:rPr><w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic" w:hAnsi="MS Gothic" w:hint="eastAsia"/></w:rPr><w:t>${checked ? "☒" : "☐"}</w:t></w:r></w:sdtContent></w:sdt>`;

  // Word shades the space between two blocks of code, making them one.
  const isCode = (node) => !!node?.type.spec.code;
  const blocks = (parent, at) => {
    let out = "";
    parent.forEach((node, _offset, i) => {
      if (isCode(node) && i && isCode(parent.child(i - 1))) out += SPACER;
      out += block(node, at);
    });
    return out;
  };

  function block(node, at) {
    const kind = node.type.name;
    // A list item that starts with something Word can't number gets a line first.
    const first = at.item && !/^(paragraph|heading)$/.test(kind) ? paragraph("", at, at.style) : "";
    switch (kind) {
      case "paragraph":
        return paragraph(inline(node, at), at, at.style);
      case "heading": {
        const content = inline(node, at);
        return paragraph(bookmarks.has(node) ? bookmark(bookmarks.get(node), content) : content, at, "Heading" + node.attrs.level);
      }
      case "blockquote": {
        const inside = { ...at, left: at.left + STEP, width: at.width - STEP, style: "Quote", listed: false };
        return first + blocks(node, inside);
      }
      case "horizontal_rule":
        return first + paragraph("", at, "Divider");
      case "code_block":
      case "html_block":
      case "frontmatter":
        return first + paragraph(run(node.textContent), at, "CodeBlock");
      case "bullet_list":
      case "ordered_list":
        return first + list(node, at);
      case "table":
        return first + table(node, at);
      case "footnote_def":
        // Its text goes with its mark. Without one, it stays where it is.
        if (uses.has(noteKey(node)) && notes.get(noteKey(node)) === node) return first;
        return first + paragraph(run(node.attrs.label, '<w:vertAlign w:val="superscript"/>'), at, at.style) + blocks(node, at);
      default:
        return first + (node.isTextblock ? paragraph(inline(node, at), at, at.style) : blocks(node, at));
    }
  }

  function list(node, at) {
    const level = Math.min(at.level + 1, LEVELS.length - 1);
    let id = 1;
    if (node.type.name === "ordered_list") id = numbered.push({ level, start: Math.max(0, node.attrs.start) }) + 1;
    // A list inside another is one step further in, and one in a quotation starts at its edge.
    const left = at.level < 0 ? at.left + listIndent(0) : at.left + STEP;
    const inside = { ...at, left, width: at.width - (left - at.left), level, listed: true, tight: node.attrs.tight, style: at.style || "ListParagraph" };
    let out = "";
    node.forEach((item) => (out += blocks(item, Object.assign(inside, { item: { list: id, level, checked: item.attrs.checked } }))));
    // Word would leave no room between this list and one right after it.
    if (at.level >= 0) return out;
    const last = out.lastIndexOf("<w:p>");
    return out.slice(0, last) + out.slice(last).replace(CLOSE_UP, '<w:contextualSpacing w:val="0"/>');
  }

  function table(node, at) {
    // Columns share the width by how much is in them.
    const sizes = [];
    node.forEach((row) =>
      row.forEach((cell, _offset, i) => {
        let size = cell.textContent.length;
        cell.descendants((inner) => void (size += inner.type.name === "image" ? 20 : 0));
        sizes[i] = Math.max(sizes[i] || 6, Math.min(40, size));
      }),
    );
    const total = sizes.reduce((a, b) => a + b, 0);
    const widths = sizes.map((n) => Math.floor((at.width * n) / total));
    let rows = "";
    node.forEach((row, _offset, r) => {
      let cells = "";
      row.forEach((cell, _at, c) => {
        const inside = { part: at.part, left: 0, width: widths[c] - 216, level: -1, style: "TableText" };
        let content = "";
        cell.forEach((p) => (content += paragraph(inline(p, inside, !r), inside, "TableText", cell.attrs.align)));
        cells += `<w:tc><w:tcPr><w:tcW w:w="${widths[c]}" w:type="dxa"/>${r ? "" : '<w:shd w:val="clear" w:color="auto" w:fill="F3F3F3"/>'}</w:tcPr>${content}</w:tc>`;
      });
      rows += `<w:tr><w:trPr><w:cantSplit/>${r ? "" : "<w:tblHeader/>"}</w:trPr>${cells}</w:tr>`;
    });
    return (
      `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblInd w:w="${at.left}" w:type="dxa"/></w:tblPr>` +
      `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rows}</w:tbl>${SPACER}`
    );
  }

  const [pageWidth, pageHeight] = PAPER[paper] || PAPER.a4;
  const place = (to, style) => ({ part: to, left: 0, width: pageWidth - 2 * MARGIN, level: -1, style, item: null, listed: false, tight: true });
  const content = blocks(doc, place(body, "")) || "<w:p/>";

  // Each note starts with its own number.
  const number = '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>';
  const noteBodies = footnotes.map((key, i) => {
    const made = blocks(notes.get(key), place(noteText, "FootnoteText"));
    const simple = notes.get(key).firstChild.type.name === "paragraph";
    const text = simple ? made.replace(/<\/w:pPr>/, (end) => end + number) : `<w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>${number}</w:p>${made}`;
    return `<w:footnote w:id="${i + 1}">${text}</w:footnote>`;
  });
  const line = (id, type, mark) => `<w:footnote w:type="${type}" w:id="${id}"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:${mark}/></w:r></w:p></w:footnote>`;

  const relationships = (entries) =>
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    entries.map(({ id, type, to, external }) => `<Relationship Id="${id}" Type="${type.includes(":") ? type : `${OFFICE}/${type}`}" Target="${xml(to)}"${external ? ' TargetMode="External"' : ""}/>`).join("") +
    "</Relationships>";
  const types = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
  const now = new Date().toISOString().replace(/\.\d+/, "");

  return zip([
    [
      "[Content_Types].xml",
      `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        ["png", "jpeg", "gif"].map((t) => `<Default Extension="${t}" ContentType="image/${t}"/>`).join("") +
        `<Override PartName="/word/document.xml" ContentType="${types}document.main+xml"/>` +
        ["styles", "numbering", "footnotes", "settings"].map((name) => `<Override PartName="/word/${name}.xml" ContentType="${types}${name}+xml"/>`).join("") +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    ],
    [
      "_rels/.rels",
      relationships([
        { id: "rId1", type: "officeDocument", to: "word/document.xml" },
        { id: "rId2", type: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", to: "docProps/core.xml" },
      ]),
    ],
    [
      "docProps/core.xml",
      `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
        `<dc:title>${xml(title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`,
    ],
    [
      "word/document.xml",
      `${HEAD}<w:document ${NAMESPACES}><w:body>${content}<w:sectPr><w:pgSz w:w="${pageWidth}" w:h="${pageHeight}"/><w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ],
    [
      "word/footnotes.xml",
      `${HEAD}<w:footnotes ${NAMESPACES}>${line(-1, "separator", "separator")}${line(0, "continuationSeparator", "continuationSeparator")}${noteBodies.join("")}</w:footnotes>`,
    ],
    ["word/styles.xml", styles(font)],
    ["word/numbering.xml", numbering(numbered)],
    [
      // Without the mode, Word opens it as a file from 2007.
      "word/settings.xml",
      `${HEAD}<w:settings ${W}><w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`,
    ],
    [
      "word/_rels/document.xml.rels",
      relationships([...["styles", "numbering", "footnotes", "settings"].map((name, i) => ({ id: "rId" + (i + 1), type: name, to: name + ".xml" })), ...body.relations.values()]),
    ],
    ["word/_rels/footnotes.xml.rels", relationships([...noteText.relations.values()])],
    ...[...media.values()].map(({ name, bytes }) => ["word/media/" + name, bytes]),
  ]);
}

// Labels are the same whatever their capitals.
const noteKey = (node) => node.attrs.label.toLowerCase();

// ---------------------------------------------------------------- the zip file

const CRC = new Uint32Array(256).map((_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
const crc32 = (bytes) => {
  let c = ~0;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
};

// files: [name, text or bytes]. Text is compressed; pictures already are.
async function zip(files) {
  const encoder = new TextEncoder();
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const [name, content] of files) {
    const isText = typeof content === "string";
    const bytes = isText ? encoder.encode(content) : content;
    const packed = isText ? new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()) : bytes;
    const label = encoder.encode(name);
    // Version 2.0, then names in UTF-8, the method, and 1 January 1980.
    const fields = new DataView(new ArrayBuffer(26));
    [20, 0x800, isText ? 8 : 0, 0, 0x21].forEach((n, i) => fields.setUint16(i * 2, n, true));
    [crc32(bytes), packed.length, bytes.length].forEach((n, i) => fields.setUint32(10 + i * 4, n, true));
    fields.setUint16(22, label.length, true);
    parts.push(new Uint8Array([80, 75, 3, 4]), new Uint8Array(fields.buffer), label, packed);
    const rest = new DataView(new ArrayBuffer(14));
    rest.setUint32(10, offset, true);
    directory.push(new Uint8Array([80, 75, 1, 2, 20, 0]), new Uint8Array(fields.buffer), new Uint8Array(rest.buffer), label);
    offset += 30 + label.length + packed.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directory.reduce((n, b) => n + b.length, 0), true);
  end.setUint32(16, offset, true);
  return new Uint8Array(await new Blob([...parts, ...directory, new Uint8Array(end.buffer)]).arrayBuffer());
}
