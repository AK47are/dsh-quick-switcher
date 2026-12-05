import assert from "node:assert/strict";
import test from "node:test";
import { modeSeedsOf } from "../src/core/lib/mode-seeds.js";

function moduleOf(id, seed, isEnabled = true) {
  return { id, isEnabled, entry: seed === null ? null : { seed } };
}

test("only enabled modules with a non-empty entry seed are listed", () => {
  assert.deepEqual(
    modeSeedsOf([
      moduleOf("sessions", ""),
      moduleOf("workspaces", "+"),
      moduleOf("files", "@", false),
      moduleOf("bare", null),
    ]),
    ["+"],
  );
});

test("duplicate seeds collapse and the display order is fixed", () => {
  assert.deepEqual(
    modeSeedsOf([moduleOf("b", "!"), moduleOf("a", "+"), moduleOf("c", "!")]),
    ["+", "!"],
  );
});

test("unknown seeds keep registry order after the built-in ones", () => {
  assert.deepEqual(
    modeSeedsOf([moduleOf("x", "*"), moduleOf("b", "!"), moduleOf("y", "%")]),
    ["!", "*", "%"],
  );
});

test("a missing entry or a non-string seed contributes nothing", () => {
  assert.deepEqual(
    modeSeedsOf([
      { id: "bare", isEnabled: true },
      { id: "bad", isEnabled: true, entry: { seed: 1 } },
      { id: "empty", isEnabled: true, entry: null },
    ]),
    [],
  );
});
