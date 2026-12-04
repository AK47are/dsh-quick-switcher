import assert from "node:assert/strict";
import test from "node:test";
import { formatHintKeys, formatKeyTokens } from "../src/core/panel/key-labels.js";

test("macOS prints the modifier glyphs and keeps the key name as a word", () => {
  assert.deepEqual(formatKeyTokens("Shift+Enter", "macos"), [
    { text: "⇧", label: "Shift" },
    { text: "Enter" },
  ]);
  assert.deepEqual(formatKeyTokens("Alt+I", "macos"), [
    { text: "⌥", label: "Alt" },
    { text: "I" },
  ]);
});

test("Windows keeps words and adds the separator token", () => {
  assert.deepEqual(formatKeyTokens("Shift+Enter", "windows"), [
    { text: "Shift" },
    { text: "+", separator: true },
    { text: "Enter" },
  ]);
});

test("Linux keeps words without a separator", () => {
  assert.deepEqual(formatKeyTokens("Shift+Enter", "linux"), [
    { text: "Shift" },
    { text: "Enter" },
  ]);
});

test("an unknown platform falls back to the Linux shape", () => {
  assert.deepEqual(formatKeyTokens("Alt+I", undefined), [
    { text: "Alt" },
    { text: "I" },
  ]);
  assert.deepEqual(formatKeyTokens("Alt+I", "plan9"), [
    { text: "Alt" },
    { text: "I" },
  ]);
});

test("a literal trigger key is never split", () => {
  assert.deepEqual(formatKeyTokens("+", "windows"), [{ text: "+" }]);
  assert.deepEqual(formatKeyTokens("@", "macos"), [{ text: "@" }]);
  assert.deepEqual(formatKeyTokens("↑", "windows"), [{ text: "↑" }]);
  assert.deepEqual(formatKeyTokens("Esc", "macos"), [{ text: "Esc" }]);
});

test("modifiers sort into the official order regardless of spelling", () => {
  assert.deepEqual(
    formatKeyTokens("Shift+Ctrl+K", "macos").map((token) => token.text),
    ["⌃", "⇧", "K"],
  );
  assert.deepEqual(
    formatKeyTokens("SHIFT+Enter", "windows").map((token) => token.text),
    ["Shift", "+", "Enter"],
  );
  assert.deepEqual(
    formatKeyTokens("Ctrl+Alt+Delete", "windows").map((token) => token.text),
    ["Ctrl", "+", "Alt", "+", "Delete"],
  );
});

test("a key name may itself contain the plus sign", () => {
  assert.deepEqual(formatKeyTokens("Ctrl++", "macos"), [
    { text: "⌃", label: "Control" },
    { text: "+" },
  ]);
});

test("every key of a hint expands in order", () => {
  assert.deepEqual(
    formatHintKeys(["↑", "↓"], "macos").map((token) => token.text),
    ["↑", "↓"],
  );
  assert.deepEqual(
    formatHintKeys(["Shift+Enter", "Esc"], "windows").map((token) => token.text),
    ["Shift", "+", "Enter", "Esc"],
  );
  assert.deepEqual(formatHintKeys(undefined, "macos"), []);
});
