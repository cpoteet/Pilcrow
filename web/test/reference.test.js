import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SHORTCUTS } from "../src/reference.js";

// What the menu bar has for each action, as the page writes shortcuts.
const menu = {};
for (const [, name, key, mods = ".command"] of readFileSync(new URL("../../Sources/MainMenu.swift", import.meta.url), "utf8").matchAll(
  /action\(\w+, "[^"]*", "(\w+)", "([^"]+)"(?:, \[([^\]]*)\])?, target/g,
)) {
  const has = (m) => mods.includes(m);
  const parts = [has(".control") && "Ctrl", has(".command") && "Mod", has(".option") && "Alt", has(".shift") && "Shift"];
  menu[name] = [...parts.filter(Boolean), key === "\\t" ? "Tab" : key.toUpperCase()].join("-");
}

test("the quick reference has the menu bar's shortcuts", () => {
  const listed = Object.values(SHORTCUTS).flatMap((rows) => rows.flatMap(([, keys]) => Object.entries(keys)));
  for (const [name, keys] of listed) {
    // These two aren't the page's actions.
    if (name === "print" || name === "pastePlain") continue;
    assert.equal(keys.replace("\u2212", "-"), menu[name], name);
  }
});
