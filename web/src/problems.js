// Markdown that likely isn't meant, each as { offset, line, what, why }.

const UNCLOSED = "isn\u2019t closed";
const OPEN_FENCE = /^ {0,3}(`{3,}|~{3,})/;
const CLOSE_FENCE = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/;

// HTML blocks that run until a closing mark rather than a blank line.
const HTML_ENDS = [
  [/^ {0,3}<(script|pre|style|textarea)(?=[\s>]|$)/i, (tag) => new RegExp(`</${tag}>`, "i"), "HTML block"],
  [/^ {0,3}<!--/, () => /-->/, "Comment"],
  [/^ {0,3}<\?/, () => /\?>/, "HTML block"],
  [/^ {0,3}<!\[CDATA\[/, () => /\]\]>/, "HTML block"],
  [/^ {0,3}<![A-Za-z]/, () => />/, "HTML block"],
];

// A footnote, or a link's [label], that stayed text because nothing defines it.
const LOOSE_NOTE = /(?<!\\)\[\^([^\]\s]+)\]/g;
const LOOSE_LINK = /(?<!\\)\[((?:[^[\]\\]|\\.)*)\]\[((?:[^[\]\\]|\\.)*)\]/g;
// A footnote's or a link's definition, as it starts a line.
const DEFINITION = /^[ \t>]*\[((?:[^[\]\\]|\\.)+)\]:/gm;
const normal = (text) => text.replace(/\s+/g, " ").trim().toLowerCase();

function unclosedFence(src) {
  const open = OPEN_FENCE.exec(src);
  if (!open) return false;
  const lines = src.trimEnd().split("\n");
  const close = lines.length > 1 && CLOSE_FENCE.exec(lines.at(-1));
  return !close || close[1][0] !== open[1][0] || close[1].length < open[1].length;
}

function unclosedHtml(src) {
  for (const [start, end, what] of HTML_ENDS) {
    const open = start.exec(src);
    if (open) return end(open[1]).test(src.slice(open[0].length)) ? null : what;
  }
  return null;
}

function lineFinder(source) {
  const starts = [0];
  for (let i = source.indexOf("\n"); i >= 0; i = source.indexOf("\n", i + 1)) starts.push(i + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
}

export function findProblems(tree, source) {
  const found = [];
  const lineAt = lineFinder(source);
  const add = (offset, what, why) => found.push({ offset, line: lineAt(offset), what, why });
  const slice = (node) => source.slice(node.position.start.offset, node.position.end.offset);
  // Labels defined inside a block that isn't closed, so undefined only because of it.
  const takenIn = new Set();
  const unclosed = (node, what) => {
    for (const m of slice(node).matchAll(DEFINITION)) takenIn.add(normal(m[1]));
    add(node.position.start.offset, what, UNCLOSED);
  };
  const loose = new Map();
  const addLoose = (key, ...problem) => {
    add(...problem);
    loose.set(found.at(-1), normal(key));
  };

  const visit = (node, phrasing = false) => {
    if (!node.position) return;
    switch (node.type) {
      case "code":
        if (unclosedFence(slice(node))) unclosed(node, "Code block");
        return;
      case "html": {
        const what = !phrasing && unclosedHtml(slice(node));
        if (what) unclosed(node, what);
        return;
      }
      case "table": {
        const wide = node.children.filter((row) => row.children.length > node.align.length);
        if (wide.length) add(wide[0].position.start.offset, wide.length > 1 ? "Table rows" : "Table row", `${wide.length > 1 ? "have" : "has"} more cells than the header`);
        break;
      }
      case "text": {
        const src = slice(node);
        const at = node.position.start.offset;
        for (const m of src.matchAll(LOOSE_NOTE)) addLoose(`^${m[1]}`, at + m.index, `Footnote [^${m[1]}]`, "has no note");
        for (const m of src.matchAll(LOOSE_LINK)) {
          const [, words, label] = m;
          const name = label || words;
          if (!name.trim() || words.startsWith("^") || name.startsWith("^")) continue;
          addLoose(name, at + m.index + (label ? words.length + 2 : 0), `Link [${name}]`, "has no address");
        }
        return;
      }
    }
    const inside = phrasing || /^(paragraph|heading|tableCell)$/.test(node.type);
    node.children?.forEach((child) => visit(child, inside));
  };
  visit(tree);
  // A block that isn't closed comes first, as what it takes in can cause the rest.
  const swallows = (p) => (p.why === UNCLOSED ? 0 : 1);
  return found.filter((p) => !takenIn.has(loose.get(p))).sort((a, b) => swallows(a) - swallows(b) || a.offset - b.offset);
}
