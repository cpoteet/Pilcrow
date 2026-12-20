import { test } from "node:test";
import assert from "node:assert/strict";
import { dropIndex, moved } from "../src/tab-drag.js";

// Three tabs 100 wide, side by side.
const mids = [50, 150, 250];
const at = (from, center) => dropIndex(mids, from, center, 50);

test("a neighbour yields once the dragged tab's edge passes its middle", () => {
  assert.equal(at(0, 60), 0);
  assert.equal(at(0, 99), 0);
  assert.equal(at(0, 101), 1);
  assert.equal(at(0, 400), 2);
  assert.equal(at(2, 201), 2);
  assert.equal(at(2, 199), 1);
  assert.equal(at(2, 0), 0);
  assert.equal(at(1, 150), 1);
});

test("held at either end, the dragged tab goes first or last, fractions of a pixel aside", () => {
  assert.equal(at(0, 250), 2);
  assert.equal(at(0, 249.6), 2);
  assert.equal(at(2, 50), 0);
  assert.equal(at(2, 50.4), 0);
  assert.equal(at(1, 250), 2);
  assert.equal(at(1, 50), 0);
});

test("the slot counts in the list without the dragged tab", () => {
  const ids = ["a", "b", "c"];
  assert.deepEqual(moved(ids, 0, at(0, 400)), ["b", "c", "a"]);
  assert.deepEqual(moved(ids, 0, at(0, 160)), ["b", "a", "c"]);
  assert.deepEqual(moved(ids, 2, at(2, 0)), ["c", "a", "b"]);
  assert.deepEqual(moved(ids, 1, at(1, 150)), ids);
  assert.deepEqual(ids, ["a", "b", "c"]);
});
