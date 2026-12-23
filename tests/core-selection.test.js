import assert from "node:assert/strict";
import test from "node:test";
import {
  anchorSelection,
  resolveSelection,
  rowSignature,
} from "../src/core/panel/selection.js";

const rowsOf = (...keys) => keys.map((key) => ({ key }));

test("a first render anchors the row the caller selected", () => {
  const rows = rowsOf("p:plugins", "p:schedules");
  const next = anchorSelection(null, rows, "#", 1);
  assert.equal(next.selected, 1);
  assert.deepEqual(next.anchor, {
    query: "#",
    signature: rowSignature(rows),
    key: "p:schedules",
  });
});

test("rows inserted above the anchor keep the caret on the same row", () => {
  const before = rowsOf("p:plugins", "p:schedules");
  const anchor = anchorSelection(null, before, "#plugin", 1);
  const after = rowsOf("b:remote", "p:plugins", "p:schedules");
  const next = anchorSelection(anchor.anchor, after, "#plugin", 1);
  assert.equal(next.selected, 2);
  assert.equal(after[next.selected].key, "p:schedules");
  assert.equal(next.anchor.key, "p:schedules");
  assert.equal(next.anchor.signature, rowSignature(after));
});

test("the correction stays put on the following render", () => {
  const before = rowsOf("a", "b");
  const first = anchorSelection(null, before, "#", 1);
  const after = rowsOf("new", "a", "b");
  const corrected = anchorSelection(first.anchor, after, "#", 1);
  const stable = anchorSelection(corrected.anchor, after, "#", corrected.selected);
  assert.equal(corrected.selected, 2);
  assert.equal(stable.selected, 2);
});

test("a selection moved on the same rows becomes the new anchor", () => {
  const rows = rowsOf("a", "b", "c");
  const first = anchorSelection(null, rows, "#", 0);
  const moved = anchorSelection(first.anchor, rows, "#", 2);
  assert.equal(moved.selected, 2);
  assert.equal(moved.anchor.key, "c");

  const refreshed = rowsOf("new", "a", "b", "c");
  const kept = anchorSelection(moved.anchor, refreshed, "#", 2);
  assert.equal(kept.selected, 3);
  assert.equal(refreshed[kept.selected].key, "c");
});

test("a query edit adopts the new selection and rows arriving from empty pick the first row", () => {
  const before = rowsOf("p:plugins");
  const first = anchorSelection(null, before, "#", 0);
  const edited = rowsOf("p:plugins", "b:remote");
  const byQuery = anchorSelection(first.anchor, edited, "#remote", 1);
  assert.equal(byQuery.selected, 1);
  assert.equal(byQuery.anchor.query, "#remote");
  assert.equal(byQuery.anchor.key, "b:remote");

  const empty = anchorSelection(null, [], "#remote", 0);
  const arrived = rowsOf("b:remote");
  const landed = anchorSelection(empty.anchor, arrived, "#remote", 0);
  assert.equal(landed.selected, 0);
  assert.equal(landed.anchor.key, "b:remote");
});

test("a removed anchor leaves the caller's clamped choice in charge", () => {
  const before = rowsOf("a", "b", "c");
  const first = anchorSelection(null, before, "#", 2);
  const shorter = rowsOf("a", "b");
  const next = anchorSelection(first.anchor, shorter, "#", 2);
  assert.equal(next.selected, 2);
  assert.equal(next.anchor.key, undefined);
});

test("a surviving anchor wins over the stale index when the list shrinks above it", () => {
  const before = rowsOf("a", "b", "c", "d", "e", "f", "g", "h", "i", "j");
  const first = resolveSelection(null, before, "#", 8);
  const after = rowsOf("f", "g", "h", "i", "j");
  const next = resolveSelection(first.anchor, after, "#", 8);
  assert.equal(next.selected, 3);
  assert.equal(after[next.selected].key, "i");
  assert.equal(next.anchor.key, "i");
  assert.equal(next.anchor.signature, rowSignature(after));
});

test("a removed anchor clamps the caller's choice in the same decision", () => {
  const before = rowsOf("a", "b", "c", "d");
  const first = resolveSelection(null, before, "#", 3);
  const after = rowsOf("a", "b", "c");
  const next = resolveSelection(first.anchor, after, "#", 3);
  assert.equal(next.selected, 2);
  assert.equal(after[next.selected].key, "c");
  assert.equal(next.anchor.key, undefined);
  assert.equal(next.anchor.signature, rowSignature(after));
});

test("an empty list clamps to zero and adopts the first arriving row", () => {
  const before = rowsOf("a", "b");
  const first = resolveSelection(null, before, "#", 1);
  const empty = resolveSelection(first.anchor, [], "#", 1);
  assert.equal(empty.selected, 0);
  assert.equal(empty.anchor.key, undefined);

  const arrived = rowsOf("x", "y");
  const next = resolveSelection(empty.anchor, arrived, "#", 0);
  assert.equal(next.selected, 0);
  assert.equal(next.anchor.key, "x");
});
