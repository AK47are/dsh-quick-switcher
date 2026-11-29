/* Query input: the value stays one logical line while the box soft-wraps. */

/** Line height the stylesheet gives the query textarea. */
export const INPUT_LINE_HEIGHT = 22;

/** Top and bottom padding inside the textarea, in pixels. */
export const INPUT_PADDING_Y = 18;

/** The box stops growing after this many lines and scrolls instead. */
export const INPUT_MAX_LINES = 5;

/** One line plus the inner padding: the box an empty query shows. */
export const INPUT_MIN_HEIGHT = INPUT_LINE_HEIGHT + INPUT_PADDING_Y;

/** Five lines plus the inner padding; past this the textarea scrolls. */
export const INPUT_MAX_HEIGHT = INPUT_LINE_HEIGHT * INPUT_MAX_LINES + INPUT_PADDING_Y;

/**
 * Flatten a pasted or composed value into the single logical line the panel
 * matches against.
 *
 * A run of line breaks becomes one space so a pasted paragraph keeps its word
 * boundaries without gaining hard breaks. The replaced single-line input had
 * the browser sanitize line breaks away entirely, which glued the last word of
 * one line to the first word of the next; a soft-wrapped box should not send
 * that glue to the model or to a filter. Tabs and other whitespace are left
 * alone because they can be part of a path or a command.
 */
export function normalizeQueryInput(value) {
  if (typeof value !== "string") return "";
  return value.replace(/(?:\r\n|[\r\n\u2028\u2029])+/gu, " ");
}

/**
 * Measure the collapsed textarea into a box height.
 *
 * `scrollHeight` is the text's full rendered height including the textarea's
 * own padding, so the returned height is directly usable as a border-box
 * height. Empty and one-line content both settle on the minimum: the minimum
 * is what keeps the panel header at its historical 56px. Past five lines the
 * height clamps and the caller turns on the textarea's scrollbar, which is why
 * `isOverflowing` is reported separately rather than inferred from the height.
 */
export function inputBoxMetrics(scrollHeight, maxHeight = INPUT_MAX_HEIGHT) {
  const content = Number.isFinite(scrollHeight) ? Math.ceil(scrollHeight) : 0;
  return {
    height: Math.min(Math.max(content, INPUT_MIN_HEIGHT), maxHeight),
    isOverflowing: content > maxHeight,
  };
}
