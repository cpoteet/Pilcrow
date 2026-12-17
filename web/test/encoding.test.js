import { test } from "node:test";
import assert from "node:assert/strict";
import { decode, encode } from "../src/encoding.js";

const utf8 = (s) => new TextEncoder().encode(s);
const utf16 = (s, big) => {
  const bytes = new Uint8Array(s.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < s.length; i++) view.setUint16(i * 2, s.charCodeAt(i), !big);
  return bytes;
};
// Open, edit and save, then open again.
const edited = (file, edit) => {
  const { text, fmt } = decode(utf8(file));
  const next = edit(text);
  const out = encode(next, fmt, text);
  const again = decode(utf8(out.text));
  assert.equal(again.text, next);
  assert.equal(encode(again.text, again.fmt).text, out.text);
  // What is kept for the next save is what opening the file would give.
  assert.equal(encode(next, out.fmt, next).text, out.text);
  return out.text;
};

test("every kind of line ending is kept", () => {
  for (const s of ["a\nb\n", "a\r\nb\r\n", "a\rb\r", "a\r\nb\nc\rd", "\n\r\n\r\r\n\n", "\n\r\na", "﻿a\rb\n", "", "one line", "\r", "a\r\rb\r\n"]) {
    const { text, fmt } = decode(utf8(s));
    assert.ok(!text.includes("\r"));
    assert.equal(encode(text, fmt).text, s);
    assert.equal(encode(text, JSON.parse(JSON.stringify(fmt)), text).text, s);
  }
});

test("lines that aren't edited keep their own ending", () => {
  const file = "one\r\ntwo\nthree\rfour\r\n\r\nfive\nsix\r\n";
  assert.equal(edited(file, (t) => t.replace("three", "3")), "one\r\ntwo\n3\rfour\r\n\r\nfive\nsix\r\n");
  assert.equal(edited(file, (t) => t.replace("two", "2").replace("five", "5")), "one\r\n2\nthree\rfour\r\n\r\n5\nsix\r\n");
  assert.equal(edited(file, (t) => t.replace("two\n", "")), "one\r\nthree\rfour\r\n\r\nfive\nsix\r\n");
  assert.equal(edited(file, (t) => t.replace("two", "two\nnew")), "one\r\ntwo\nnew\nthree\rfour\r\n\r\nfive\nsix\r\n");
  assert.equal(edited(file, (t) => "zero\n" + t), "zero\r\none\r\ntwo\nthree\rfour\r\n\r\nfive\nsix\r\n");
  assert.equal(edited(file, (t) => t + "seven\n"), file + "seven\r\n");
  assert.equal(edited(file, (t) => "six\n" + t.replace("six\n", "")), "six\r\none\r\ntwo\nthree\rfour\r\n\r\nfive\n");
  assert.equal(edited("a\nb\r\nc\nd\ne\n", (t) => t.replace("b\n", "").replace("d\n", "d\nb\n")), "a\nc\nd\nb\r\ne\n");
  assert.equal(edited("a\nb\r\nc", (t) => t + "\nd"), "a\nb\r\nc\r\nd");
  // Emptying a line can't join the endings around it.
  assert.equal(edited("a\rb\nc\r\n", (t) => t.replace("b", "")), "a\r\rc\r\n");
  // Blank lines, all alike, stay with the lines they are between.
  const alike = "x\r\n\r\nx\n\nx\r\n\r\nx\n\n";
  assert.equal(edited(alike, (t) => "new\n" + t + "end"), "new\r\n" + alike + "end");
  assert.equal(edited("a\r", (t) => t + "b\nc\n"), "a\rb\rc\r");
});

test("edits all over a long file with mixed endings", () => {
  const ends = ["\n", "\r\n", "\r"];
  const lines = Array.from({ length: 30000 }, (_, i) => [i % 4 ? `line ${i}` : "", ends[(i * 7 + (i >> 3)) % 3]]);
  // An empty line's "\n" after a "\r" isn't a line of its own.
  lines.forEach((line, i) => i && !line[0] && line[1] === "\n" && lines[i - 1][1] === "\r" && (line[1] = "\r"));
  const file = lines.map((l) => l.join("")).join("");
  const changed = (i) => i % 100 === 1;
  const want = lines.map(([s, end], i) => (changed(i) ? "new " + s : s) + end).join("");
  assert.equal(edited(file, (t) => t.split("\n").map((s, i) => (changed(i) && s ? "new " + s : s)).join("\n")), want);
});

test("UTF-16 is read by its byte order mark, and written back", () => {
  for (const big of [false, true]) {
    const s = "﻿# Héllo \u{1F600}\r\n中文\r\n";
    const { text, fmt, encoding } = decode(utf16(s, big));
    assert.equal(text, "# Héllo \u{1F600}\n中文\n");
    assert.equal(encoding, big ? "utf-16be" : "utf-16le");
    assert.equal(fmt.encoding, encoding);
    assert.equal(encode(text, fmt).text, s);
  }
  // UTF-32 starts the same way, and isn't text to us.
  assert.ok(decode(new Uint8Array([255, 254, 0, 0, 65, 0, 0, 0])).text.includes("\0"));
});

test("UTF-8 and Windows-1252 as before", () => {
  assert.deepEqual(decode(utf8("﻿a\r\nb")), { text: "a\nb", fmt: { bom: true, crlf: true }, encoding: "utf-8" });
  assert.deepEqual(decode(new Uint8Array([0x63, 0x61, 0x66, 0xe9, 10])), { text: "café\n", fmt: { bom: false, crlf: false }, encoding: "windows-1252" });
  // A format from a backup that an older version made.
  assert.equal(encode("a\nb", { bom: false, crlf: true }, "a").text, "a\r\nb");
  assert.equal(encode("a\nb").text, "a\nb");
});
