import { test } from "node:test";
import assert from "node:assert/strict";
import { createLowlight, common } from "lowlight";
import { LANGUAGES, languageName, languageFor } from "../src/languages.js";

const lowlight = createLowlight(common);

test("every language in the menu is one the canvas highlights", () => {
  for (const [id, , also] of LANGUAGES) for (const spelling of [id, ...also]) assert.ok(lowlight.registered(spelling), spelling);
});

test("the menu has every language the canvas highlights", () => {
  const listed = new Set(LANGUAGES.flatMap(([id, , also]) => [id, ...also]));
  // Plain text is the field left empty, and PHP's template part is only used inside PHP.
  const missing = lowlight.listLanguages().filter((name) => !listed.has(name) && !["plaintext", "php-template"].includes(name));
  assert.deepEqual(missing, []);
});

test("the field shows a language's name, and writes what Markdown uses", () => {
  assert.equal(languageName("js"), "JavaScript");
  assert.equal(languageName("HTML"), "HTML");
  assert.equal(languageName("brainfuck"), "brainfuck", "one it doesn't know stays as written");
  assert.equal(languageFor("Objective-C"), "objectivec");
  assert.equal(languageFor("visual basic .net"), "vbnet");
  assert.equal(languageFor("js"), "js", "a spelling of its own stays");
  assert.equal(languageFor("  "), "");
  assert.equal(new Set(LANGUAGES.map(([, name]) => name)).size, LANGUAGES.length, "names are unique");
});
