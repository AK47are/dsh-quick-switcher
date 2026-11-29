/* Query input value normalization and box height: the shell's only testable
 * input rules, kept out of React so node --test can run them. */

import test from "node:test";
import assert from "node:assert/strict";
import {
  INPUT_MAX_HEIGHT,
  INPUT_MAX_LINES,
  INPUT_MIN_HEIGHT,
  inputBoxMetrics,
  normalizeQueryInput,
} from "../src/core/panel/input.js";

test("a pasted line break becomes one space", () => {
  assert.equal(normalizeQueryInput("a\nb"), "a b");
  assert.equal(normalizeQueryInput("a\r\nb"), "a b");
  assert.equal(normalizeQueryInput("a\rb"), "a b");
  assert.equal(normalizeQueryInput("a\u2028b\u2029c"), "a b c");
});

test("a run of line breaks collapses to one space", () => {
  assert.equal(normalizeQueryInput("a\n\n\nb"), "a b");
  assert.equal(normalizeQueryInput("a\r\n\r\nb"), "a b");
});

test("a trailing line break leaves one trailing space", () => {
  assert.equal(normalizeQueryInput("question?\n"), "question? ");
});

test("a single-line value keeps its tabs and spacing", () => {
  assert.equal(normalizeQueryInput("a b"), "a b");
  assert.equal(normalizeQueryInput("a\tb"), "a\tb");
  assert.equal(normalizeQueryInput(""), "");
});

test("a non-string value normalizes to empty", () => {
  assert.equal(normalizeQueryInput(null), "");
  assert.equal(normalizeQueryInput(undefined), "");
});

test("the box stays at one line until the text wraps", () => {
  assert.deepEqual(inputBoxMetrics(0), {
    height: INPUT_MIN_HEIGHT,
    isOverflowing: false,
  });
  assert.deepEqual(inputBoxMetrics(INPUT_MIN_HEIGHT), {
    height: INPUT_MIN_HEIGHT,
    isOverflowing: false,
  });
  assert.deepEqual(inputBoxMetrics(INPUT_MIN_HEIGHT + 22), {
    height: INPUT_MIN_HEIGHT + 22,
    isOverflowing: false,
  });
});

test("the box grows to five lines and then reports overflow", () => {
  assert.deepEqual(inputBoxMetrics(INPUT_MAX_HEIGHT), {
    height: INPUT_MAX_HEIGHT,
    isOverflowing: false,
  });
  assert.deepEqual(inputBoxMetrics(INPUT_MAX_HEIGHT + 1), {
    height: INPUT_MAX_HEIGHT,
    isOverflowing: true,
  });
});

test("the cap is exactly five lines of text", () => {
  assert.equal(INPUT_MAX_LINES, 5);
  assert.equal(INPUT_MAX_HEIGHT, INPUT_MIN_HEIGHT + 22 * (INPUT_MAX_LINES - 1));
});

test("a fractional or unknown measurement still settles on a usable box", () => {
  assert.deepEqual(inputBoxMetrics(61.4), {
    height: 62,
    isOverflowing: false,
  });
  assert.deepEqual(inputBoxMetrics(Number.NaN), {
    height: INPUT_MIN_HEIGHT,
    isOverflowing: false,
  });
});
