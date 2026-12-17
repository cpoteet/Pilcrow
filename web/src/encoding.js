// A file's bytes as text, and back. In the editor every line ends in "\n". What
// the file does instead is kept beside the text as its format, fmt:
//   bom: it starts with a byte order mark
//   encoding: "utf-16le" or "utf-16be"; otherwise it is written as UTF-8
//   crlf, cr: every line ends that way
//   ends: when they differ, each line's ending in turn: n, r or w (for "\r\n")

const ENDS = { n: "\n", r: "\r", w: "\r\n" };
const LETTERS = { "\n": "n", "\r": "r", "\r\n": "w" };

const strict = (encoding, bytes) => {
  try {
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
};

// { text, fmt, encoding }. UTF-16 if its byte order mark says so, then UTF-8 if
// it is valid, and Windows-1252 otherwise.
export function decode(bytes) {
  const wide = { "255,254": "utf-16le", "254,255": "utf-16be" }[bytes.slice(0, 2).join()];
  let encoding = wide;
  let text = wide ? strict(wide, bytes) : null;
  if (text === null) text = strict((encoding = "utf-8"), bytes);
  if (text === null) text = new TextDecoder((encoding = "windows-1252")).decode(bytes);
  const bom = text.charCodeAt(0) === 0xfeff;
  if (bom) text = text.slice(1);
  const found = text.match(/\r\n?|\n/g) || [];
  const kinds = new Set(found);
  const only = kinds.size === 1 ? found[0] : "";
  const fmt = { bom, crlf: only === "\r\n" };
  if (only === "\r") fmt.cr = true;
  if (kinds.size > 1) fmt.ends = found.map((end) => LETTERS[end]).join("");
  if (encoding === wide) fmt.encoding = wide;
  return { text: text.replace(/\r\n?/g, "\n"), fmt, encoding };
}

// What to write for text, and its format from then on. saved is the text that
// fmt describes, so that each line that was in it keeps its own ending.
export function encode(text, fmt = {}, saved = text) {
  let out = text;
  if (fmt.ends) {
    const lines = text.split("\n");
    const ends = endings(saved.split("\n"), lines, fmt.ends);
    out = lines.map((line, i) => line + (ENDS[ends[i]] || "")).join("");
    fmt = { ...fmt, ends: ends.join("") };
  } else if (fmt.crlf || fmt.cr) out = text.replace(/\n/g, fmt.cr ? "\r" : "\r\n");
  return { text: (fmt.bom ? "﻿" : "") + out, fmt };
}

// The endings of the new lines. An edited line keeps the one it had, and an
// added line takes the one above it.
function endings(old, lines, ends) {
  const from = matchLines(old, lines);
  // A line that was moved keeps its own too.
  const where = new Map();
  old.forEach((line, i) => where.set(line, where.has(line) ? -1 : i));
  lines.forEach((line, i) => {
    if (line && old[from[i]] !== line && where.get(line) >= 0) from[i] = where.get(line);
  });
  const out = [];
  for (let i = 0; i < lines.length - 1; i++) {
    // The last line of a file has no ending to keep.
    const end = ends[from[i]] || ends[ends.length - 1];
    // An empty line's "\n" right after a "\r" would be read as one ending.
    out.push(end === "n" && !lines[i] && out[i - 1] === "r" ? "r" : end);
  }
  return out;
}

// For each line of b, the line of a that it is, or that it took the place of.
export function matchLines(a, b) {
  const from = new Array(b.length).fill(0);
  const work = [[0, a.length, 0, b.length]];
  while (work.length) {
    let [a0, a1, b0, b1] = work.pop();
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) from[b0++] = a0++;
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) from[--b1] = --a1;
    if (b0 === b1) continue;
    const pairs = a0 < a1 ? commonLines(a, b, a0, a1, b0, b1) : [];
    if (!pairs.length) {
      for (let i = b0; i < b1; i++) from[i] = Math.max(0, Math.min(a0 + i - b0, a1 - 1));
      continue;
    }
    // What is between them may have more in common.
    let [x, y] = [a0, b0];
    for (const [i, j] of [...pairs, [a1, b1]]) {
      if (y < j) work.push([x, i, y, j]);
      if (j < b1) from[j] = i;
      [x, y] = [i + 1, j + 1];
    }
  }
  return from;
}

// Pairs of equal lines, in order on both sides: of the lines that are there only
// once, or of all in a stretch without any, if it is short enough to compare.
function commonLines(a, b, a0, a1, b0, b1) {
  const seen = new Map();
  for (let i = a0; i < a1; i++) seen.set(a[i], seen.has(a[i]) ? null : { i });
  for (let j = b0; j < b1; j++) {
    const line = seen.get(b[j]);
    if (line) line.j = line.j === undefined ? j : -1;
  }
  // The longest run of them that goes the same way in b.
  const tops = [];
  for (const line of seen.values()) {
    if (!(line?.j >= 0)) continue;
    let [low, high] = [0, tops.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (tops[mid].j < line.j) low = mid + 1;
      else high = mid;
    }
    line.before = tops[low - 1];
    tops[low] = line;
  }
  const pairs = [];
  for (let line = tops.at(-1); line; line = line.before) pairs.push([line.i, line.j]);
  pairs.reverse();
  const [n, m] = [a1 - a0, b1 - b0];
  if (pairs.length || n * m > 1e6) return pairs;

  const width = m + 1;
  const longest = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      longest[i * width + j] =
        a[a0 + i] === b[b0 + j]
          ? longest[(i + 1) * width + j + 1] + 1
          : Math.max(longest[(i + 1) * width + j], longest[i * width + j + 1]);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[a0 + i] === b[b0 + j]) pairs.push([a0 + i++, b0 + j++]);
    else if (longest[(i + 1) * width + j] >= longest[i * width + j + 1]) i++;
    else j++;
  }
  return pairs;
}
