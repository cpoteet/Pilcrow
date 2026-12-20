// The cursor carried between the views, parsing only its block (see CLAUDE.md).
import { TextSelection } from "prosemirror-state";
import { serializeDoc, parseMarkdown, sourceLayout } from "./markdown.js";
import { letters } from "./clear.js";

// Inline nodes as the Markdown shows them: breaks end a line, the rest have no text.
const leafText = (node) => (/^(hard|soft)_break$/.test(node.type.name) ? "\n" : "");
const textOf = (doc, from, to) => doc.textBetween(from, to, "", leafText);

// Fenced code and front matter: their text starts on the second line.
const firstLineSkipped = (src) => (/^[ \t]*(```|~~~|---|\+\+\+)/.test(src) ? src.indexOf("\n") + 1 || src.length : 0);

// The top-level blocks written together with doc's child index, as Markdown parsed on its own.
function group(doc, gen, text, index) {
  const places = [];
  if (serializeDoc(doc, gen, true, places) !== text || places[index] == null) return null;
  const at = places[index];
  let first = index;
  while (first > 0 && places[first - 1] === at) first--;
  const end = places.find((p) => p != null && p > at) ?? text.length;
  return { at, first, slice: parseMarkdown(text.slice(at, end), null, true).doc };
}

// A node by its child indices, with where its content starts.
function descend(root, indices) {
  let node = root;
  let start = 0;
  for (const i of indices) {
    if (i >= node.childCount) return null;
    for (let k = 0; k < i; k++) start += node.child(k).nodeSize;
    node = node.child(i);
    start += 1;
  }
  return { node, start };
}

// Where text letter t falls in places: before it, or just after the letter before it.
function sourceIndex(places, t, forward) {
  if (!forward && t > 0) return places.findIndex((_, i) => places[i + 1] >= t) + 1;
  const i = places.findIndex((_, k) => places[k + 1] > t);
  return i < 0 ? places.length - 1 : i;
}

// The Markdown offset for a canvas position, or null. forward: the start of a selection.
export function sourceOffset(doc, gen, text, head, forward = false) {
  const $head = doc.resolve(head);
  const index = $head.index(0);
  const found = group(doc, gen, text, index);
  if (!found) {
    const places = [];
    if (serializeDoc(doc, gen, true, places) !== text) return null;
    // An empty paragraph isn't written: the blank line after the block before it.
    const next = places.find((at, i) => i > index && at != null) ?? text.length;
    const end = text.slice(0, next).trimEnd().length;
    return end + (text[end] === "\n" && end + 1 < next ? 1 : 0);
  }
  const { at, first, slice } = found;
  if (!$head.parent.isTextblock) return at;
  const indices = [index - first];
  for (let d = 1; d < $head.depth; d++) indices.push($head.index(d));
  const twin = descend(slice, indices);
  const layout = twin && twin.node.type === $head.parent.type && sourceLayout(twin.node);
  if (!layout) return at;
  const rel = $head.parentOffset;
  if (!layout.spans) {
    const src = text.slice(at + layout.from, at + layout.to);
    const skip = firstLineSkipped(src);
    const places = letters(src.slice(skip), $head.parent.textContent, true);
    return at + layout.from + skip + (places ? sourceIndex(places, rel, forward) : 0);
  }
  const start = $head.start();
  let acc = 0;
  for (const [k, span] of layout.spans.entries()) {
    const last = k === layout.spans.length - 1;
    if (rel < acc + span.size || (rel === acc + span.size && (!forward || last))) {
      const chars = textOf(doc, start + acc, start + acc + span.size);
      const places = chars.length === span.size && letters(text.slice(at + span.from, at + span.to), chars);
      if (!places) return at + (rel === acc ? span.from : span.to);
      return at + span.from + sourceIndex(places, rel - acc, forward);
    }
    acc += span.size;
  }
  return at + layout.to;
}

// The selection on the canvas for an offset in the Markdown, or null.
export function canvasSelection(doc, gen, text, offset) {
  const places = [];
  if (serializeDoc(doc, gen, true, places) !== text) return null;
  let index = -1;
  doc.forEach((_, __, i) => {
    if (places[i] != null && places[i] <= offset) index = i;
  });
  if (index < 0) return TextSelection.atStart(doc);
  const { at, first, slice } = group(doc, gen, text, index);
  const rel = offset - at;
  // The first line of text that ends at or after the offset, or the last one.
  let target = null;
  slice.descendants((node, pos) => {
    if (target && target.layout.to >= rel) return false;
    const layout = node.isTextblock && sourceLayout(node);
    if (layout) target = { node, layout, $pos: slice.resolve(pos + 1) };
    return !node.isTextblock;
  });
  const fallback = () => TextSelection.near(doc.resolve(descend(doc, [index])?.start ?? 0));
  if (!target) return fallback();
  const { layout, $pos } = target;
  const indices = [];
  for (let d = 0; d < $pos.depth; d++) indices.push($pos.index(d) + (d ? 0 : first));
  const twin = descend(doc, indices);
  if (!twin || twin.node.type !== target.node.type) return fallback();
  const { node, start } = twin;
  let t = 0;
  if (!layout.spans) {
    const src = text.slice(at + layout.from, at + layout.to);
    const skip = firstLineSkipped(src);
    const letter = letters(src.slice(skip), node.textContent, true);
    if (letter) t = letter[Math.max(0, Math.min(rel - layout.from - skip, letter.length - 1))];
  } else {
    let acc = 0;
    t = null;
    for (const span of layout.spans) {
      if (rel < span.from) break;
      if (rel <= span.to) {
        const chars = textOf(doc, start + acc, start + acc + span.size);
        const letter = chars.length === span.size && letters(text.slice(at + span.from, at + span.to), chars);
        t = acc + (letter ? letter[rel - span.from] : rel === span.from ? 0 : span.size);
        break;
      }
      acc += span.size;
    }
    t ??= acc;
  }
  return TextSelection.near(doc.resolve(start + Math.min(t, node.content.size)));
}
