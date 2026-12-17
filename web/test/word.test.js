import test from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { parseMarkdown } from "../src/markdown.js";
import { toWord } from "../src/word.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

// The files in a zip, by name.
function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const files = {};
  for (let at = 0; view.getUint32(at, true) === 0x04034b50; ) {
    const size = view.getUint32(at + 18, true);
    const start = at + 30 + view.getUint16(at + 26, true);
    const data = bytes.subarray(start, start + size);
    files[new TextDecoder().decode(bytes.subarray(at + 30, start))] = view.getUint16(at + 8, true) ? inflateRawSync(data).toString() : data;
    at = start + size;
  }
  return files;
}

const word = async (text, options = {}) =>
  unzip(
    await toWord(parseMarkdown(text).doc, {
      title: "Test",
      font: "sans",
      paper: "letter",
      picture: async (src) => (src === "a.png" ? { bytes: Uint8Array.from(Buffer.from(PNG, "base64")), type: "png", width: 2000, height: 1000 } : null),
      link: async (href) => (/^https?:/.test(href) ? href : null),
      ...options,
    }),
  );
const body = async (text, options) => (await word(text, options))["word/document.xml"];

test("headings, quotations and code use Word's styles", async () => {
  const xml = await body("# One\n\n### Three\n\n> Quoted\n\n```js\na\n\tb\n```\n");
  for (const style of ["Heading1", "Heading3", "Quote", "CodeBlock"]) assert.match(xml, new RegExp(`<w:pStyle w:val="${style}"/>`));
  assert.match(xml, /a<\/w:t><w:br\/><w:tab\/><w:t xml:space="preserve">b/);
  // Two blocks of code in a row stay two.
  const room = async (text) => (await body(text)).match(/"AfterTable"/g)?.length || 0;
  assert.equal(await room("```\na\n```\n\n```\nb\n```\n"), 1);
  assert.equal(await room("```\na\n```\n\ntext\n"), 0);
});

test("lists are Word's own, and numbered ones keep their start", async () => {
  // Two lists in a row have room between them.
  assert.deepEqual((await body("- a\n- b\n\n1. c\n2. d\n")).match(/contextualSpacing w:val="\d/g).map((s) => s.at(-1)), ["1", "0", "1", "0"]);
  assert.deepEqual((await body("- a\n  1. b\n\n  2. c\n")).match(/contextualSpacing w:val="\d/g).map((s) => s.at(-1)), ["1", "0", "0"]);
  const files = await word("- a\n  1. b\n\n5. c\n\n- [x] done\n- [ ] not\n");
  const xml = files["word/document.xml"];
  assert.match(xml, /<w:ilvl w:val="0"\/><w:numId w:val="1"\/>/);
  assert.match(xml, /<w:ilvl w:val="1"\/><w:numId w:val="2"\/>/);
  assert.match(files["word/numbering.xml"], /<w:num w:numId="3">.*?<w:startOverride w:val="5"\/>/);
  assert.equal(xml.match(/<w14:checked w14:val="1"\/>/g).length, 1);
  assert.equal(xml.match(/<w14:checked w14:val="0"\/>/g).length, 1);
  assert.equal((await body("1. a\n2. [x] b\n3. c\n")).match(/<w:numId w:val="2"\/>/g).length, 3);
});

test("a table keeps its heading row and alignment", async () => {
  const xml = await body("| a | b |\n| --- | --: |\n| 1 | 2 |\n");
  assert.equal(xml.match(/<w:tblHeader\/>/g).length, 1);
  assert.equal(xml.match(/<w:jc w:val="right"\/>/g).length, 2);
});

test("footnotes are Word's own, and a second mark points at the first", async () => {
  const files = await word("One[^a] two[^a] three[^b]\n\n[^a]: First\n[^b]: See [it](https://example.com)\n\n[^c]: Unused\n");
  const xml = files["word/document.xml"];
  assert.equal(xml.match(/<w:footnoteReference /g).length, 2);
  assert.match(xml, /NOTEREF _Note1 /);
  assert.match(xml, /Unused/);
  assert.match(files["word/footnotes.xml"], /First/);
  assert.match(files["word/_rels/footnotes.xml.rels"], /Target="https:\/\/example.com"/);
});

test("links: the web, a heading, and nowhere", async () => {
  const files = await word("## My *part*\n\n[a](https://example.com/?a=1&b=%) [b](#my-part) [c](javascript:alert) [d](#none)\n");
  const xml = files["word/document.xml"];
  assert.match(files["word/_rels/document.xml.rels"], /Target="https:\/\/example.com\/\?a=1&amp;b=%25" TargetMode="External"/);
  assert.match(xml, /<w:bookmarkStart w:id="\d+" w:name="_Heading1"\/>/);
  assert.match(xml, /<w:hyperlink w:anchor="_Heading1">/);
  assert.equal(xml.match(/<w:hyperlink /g).length, 2);
});

test("pictures fit the page, and one that is missing leaves its description", async () => {
  const files = await word("![A & B](a.png)\n\n![Gone](b.png) ![Web](https://example.com/c.png)\n");
  const xml = files["word/document.xml"];
  assert.match(xml, /<wp:extent cx="5943600" cy="2971800"\/><wp:docPr id="1" name="Picture 1" descr="A &amp; B"\/>/);
  assert.ok(files["word/media/image1.png"].length);
  assert.match(xml, />Gone<\/w:t>/);
  const row = (cell) => `|${` ${cell} |`.repeat(7)}`;
  const inTable = await body(`| ![](a.png) ${row("a heading that is long")}\n| --- ${row("---")}\n`);
  assert.ok(+/<wp:extent cx="(\d+)"/.exec(inTable)[1] > 300000);
  assert.match(files["word/_rels/document.xml.rels"], /Target="https:\/\/example.com\/c.png"/);
});

test("nothing in the text can break the file", async () => {
  const xml = await body("a &lt;b&gt; \u0001\uD800 <kbd>x</kbd> `c & d` \u{1F600}\n");
  assert.match(xml, /a &lt;b&gt; /);
  assert.match(xml, /&lt;kbd&gt;/);
  assert.match(xml, /c &amp; d/);
  assert.match(xml, /\u{1F600}/u);
  assert.doesNotMatch(xml, /[\u0001�]/);
});
