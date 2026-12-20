// Clear Formatting: one set of rules for the canvas and the Markdown view.
import { Transform } from "prosemirror-transform";
import { decodeString } from "micromark-util-decode-string";
import { nodes, marks } from "./schema.js";
import { parseMarkdown, serializeDoc, sourceLayout } from "./markdown.js";

// Remove every mark from a range. An address typed as it stands is plain text
// already, for all that it works as a link.
export function clearMarks(tr, from, to) {
  for (const type of Object.values(marks)) if (type !== marks.link) tr.removeMark(from, to, type);
  tr.doc.nodesBetween(from, to, (node, pos) => {
    const link = node.isInline && marks.link.isInSet(node.marks);
    if (link && !link.attrs.bare) tr.removeMark(Math.max(from, pos), Math.min(to, pos + node.nodeSize), link);
  });
  return tr;
}

// Where each letter of a piece of source ends up in the text it stands for:
// escapes and entities are shorter there, and the marks and spaces that start
// a line in a quote or a list are gone. Null when the two can't be lined up.
// literal: the source is code, where escapes and entities are only text.
export function letters(source, text, literal = false) {
  const places = [];
  let at = 0;
  for (let i = 0; i < source.length; ) {
    const raw = !literal && /^(?:\\[!-/:-@[-`{-~]|&(?:#\d{1,7}|#x[\da-f]{1,6}|[\da-z]{1,31});)/i.exec(source.slice(i, i + 40))?.[0];
    const meant = raw && decodeString(raw);
    const size = raw && meant !== raw && text.startsWith(meant, at) ? raw.length : 1;
    for (let k = 0; k < size; k++) places.push(at);
    if (size > 1) at += meant.length;
    else if (source[i] === text[at]) at++;
    i += size;
  }
  places.push(at);
  return at === text.length ? places : null;
}

// Markdown with the formatting cleared between two offsets: what the canvas
// would make of the same selection. Without a selection only the kind of block
// changes. Code, raw HTML and front matter stay as they are.
export function clearMarkdown(text, from, to) {
  const { doc, gen } = parseMarkdown(text, null, true);
  const tr = new Transform(doc);
  doc.descendants((node, pos) => {
    const layout = sourceLayout(node);
    if (!layout?.spans) return;
    // A selection that ends where a block starts doesn't include it. A cursor there does.
    if (from < to ? layout.from >= to || layout.to <= from : layout.from > to || layout.to < from) return;
    let at = pos + 1;
    for (const { from: start, to: end, size, value } of layout.spans) {
      if (from < to && start < to && end > from) {
        // Text goes letter by letter; anything else as a whole.
        const places = value != null && letters(text.slice(start, end), value);
        const a = places ? places[Math.max(0, from - start)] : 0;
        const b = places ? places[Math.min(end, to) - start] : size;
        if (a < b) clearMarks(tr, at + a, at + b);
      }
      at += size;
    }
    if (node.type === nodes.heading) tr.setNodeMarkup(pos, nodes.paragraph);
  });
  return tr.docChanged ? serializeDoc(tr.doc, gen) : text;
}
