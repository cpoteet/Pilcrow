import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMdast } from "../src/mdast.js";
import { findProblems } from "../src/problems.js";

const problems = (md) => findProblems(parseMdast(md), md).map((p) => `${p.what} at line ${p.line} ${p.why}`);

test("a document without problems", () => {
  const md = [
    "# Title",
    "",
    "```js",
    "code",
    "```",
    "",
    "~~~~",
    "```",
    "~~~~",
    "",
    "    ```",
    "    indented code",
    "",
    "<!-- closed -->",
    "",
    "<pre>",
    "x",
    "</pre>",
    "",
    "<div>",
    "ends at a blank line",
    "",
    "| a | b |",
    "|---|---|",
    "| 1 | 2 |",
    "| 3 |",
    "",
    "A note[^1], a [link][a], a [b][], [b], \\[^2], `[^3]` and \\][x].",
    "",
    "[^1]: The note.",
    "",
    "[a]: https://example.com",
    "[b]: https://example.com",
    "",
  ].join("\n");
  assert.deepEqual(problems(md), []);
});

test("code blocks that aren't closed", () => {
  assert.deepEqual(problems("Text\n\n```js\nconst a = 1\n``\n\n## More\n"), ["Code block at line 3 isn\u2019t closed"]);
  assert.deepEqual(problems("```\n"), ["Code block at line 1 isn\u2019t closed"]);
  assert.deepEqual(problems("````\ncode\n```\n"), ["Code block at line 1 isn\u2019t closed"]);
  assert.deepEqual(problems("~~~\ncode\n```\n"), ["Code block at line 1 isn\u2019t closed"]);
  assert.deepEqual(problems("```\ncode\n```js\n"), ["Code block at line 1 isn\u2019t closed"]);
  assert.deepEqual(problems("> ```\n> code\n\nAfter\n"), ["Code block at line 1 isn\u2019t closed"]);
  assert.deepEqual(problems("- ```\n  code\n"), ["Code block at line 1 isn\u2019t closed"]);
  assert.deepEqual(problems("> ```\n> code\n> ```\n"), []);
});

test("HTML blocks that aren't closed", () => {
  assert.deepEqual(problems("Para\n\n<!-- note\n\n# Heading\n"), ["Comment at line 3 isn\u2019t closed"]);
  assert.deepEqual(problems("<pre>\ncode\n\n# Heading\n"), ["HTML block at line 1 isn\u2019t closed"]);
  assert.deepEqual(problems("<script>\nx\n</pre>\n"), ["HTML block at line 1 isn\u2019t closed"]);
  assert.deepEqual(problems("<?php\necho 1;\n"), ["HTML block at line 1 isn\u2019t closed"]);
  assert.deepEqual(problems("<![CDATA[\nx\n"), ["HTML block at line 1 isn\u2019t closed"]);
  assert.deepEqual(problems("<!-- one line -->\n<style>p{}</style>\n"), []);
  assert.deepEqual(problems("Use <pre>some text</pre> here, and <!-- this.\n\n# Heading\n"), []);
});

test("table rows with more cells than the header", () => {
  assert.deepEqual(problems("Text\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 1 | 2 | 3 |\n"), ["Table row at line 6 has more cells than the header"]);
  assert.deepEqual(problems("| a |\n|---|\n| 1 | 2 |\n| 3 | 4 |\n"), ["Table rows at line 3 have more cells than the header"]);
});

test("footnotes and links that point at nothing", () => {
  assert.deepEqual(problems("See [^2] and [^1].\n\n[^1]: Here.\n"), ["Footnote [^2] at line 1 has no note"]);
  assert.deepEqual(problems("A [link][nope] and [this][].\n"), ["Link [nope] at line 1 has no address", "Link [this] at line 1 has no address"]);
  assert.deepEqual(problems("# Heading [^x]\n\n| a |\n|---|\n| [b][c] |\n"), ["Footnote [^x] at line 1 has no note", "Link [c] at line 5 has no address"]);
  assert.deepEqual(problems("*[a][b]* in **[^n]**\n"), ["Link [b] at line 1 has no address", "Footnote [^n] at line 1 has no note"]);
  assert.deepEqual(problems("Text[^1][^2]\n"), ["Footnote [^1] at line 1 has no note", "Footnote [^2] at line 1 has no note"]);
  assert.deepEqual(problems("\\[foo][bar] and [a \\] b][c]\n"), ["Link [c] at line 1 has no address"]);
});

test("blocks that aren't closed come first, then the rest in order, with where each starts", () => {
  const md = "[^z] [a][b]\n\n```\n";
  const found = findProblems(parseMdast(md), md);
  assert.deepEqual(found.map((p) => [p.what, p.offset, p.line]), [["Code block", 13, 3], ["Footnote [^z]", 0, 1], ["Link [b]", 8, 1]]);
});

test("a footnote or link whose definition an unclosed block takes in isn't a problem of its own", () => {
  const md = "A note[^1], a [link][a] and [^2].\n\n``js\ncode\n```\n\nMore.\n\n[^1]: The note.\n\n[A]:  https://example.com\n";
  assert.deepEqual(problems("A note[^1].\n\n```\ncode\n``\n\n[^1]: The note.\n"), ["Code block at line 3 isn\u2019t closed"]);
  assert.deepEqual(problems(md), ["Code block at line 5 isn\u2019t closed", "Footnote [^2] at line 1 has no note"]);
  const quoted = "A note[^x].\n\n> <!--\n>\n> [^x]: The note.\n";
  assert.deepEqual(problems(quoted), ["Comment at line 3 isn\u2019t closed"]);
});
