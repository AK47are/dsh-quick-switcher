/* Keep the highlighted row stable when a list is rebuilt without a query edit. */

/** Identity of the current row order; keys are unique within one view. */
export function rowSignature(rows) {
  return rows.map((row) => String(row?.key ?? "")).join("\u0001");
}

/**
 * Resolve the highlighted index and the row to anchor after one render.
 *
 * `previous` holds the query and row order from the last render together with
 * the key the caret was on. When rows change for the same query (an
 * asynchronous result arrives or a store refreshes), the anchored key wins so
 * newly inserted rows never move the highlight to a different destination. A
 * query edit or a removed anchor adopts the selection the caller already
 * chose.
 *
 * @param {{ query: string | null, signature: string, key: unknown } | null} previous
 * @param {readonly { key: string | number }[]} rows
 * @param {string} query
 * @param {number} selected
 * @returns {{ selected: number, anchor: { query: string, signature: string, key: unknown } }}
 */
export function anchorSelection(previous, rows, query, selected) {
  const signature = rowSignature(rows);
  const currentKey = rows[selected]?.key;
  if (
    previous !== null &&
    previous.query === query &&
    previous.key !== undefined &&
    previous.signature !== signature
  ) {
    const index = rows.findIndex((row) => String(row.key) === String(previous.key));
    if (index >= 0) {
      return {
        selected: index,
        anchor: { query, signature, key: previous.key },
      };
    }
  }
  return { selected, anchor: { query, signature, key: currentKey } };
}

/**
 * Resolve the one highlight a render commits.
 *
 * Anchoring runs before clamping, so a surviving row stays highlighted even
 * when rows before it disappear and the previous index is now past the end.
 * When no anchored row survives, the caller's selection falls back to the
 * clamped last row. Keeping both choices in one result lets the shell commit a
 * single value instead of letting a separate clamp effect overwrite the anchor
 * with a value computed from the same stale render.
 *
 * @param {{ query: string | null, signature: string, key: unknown } | null} previous
 * @param {readonly { key: string | number }[]} rows
 * @param {string} query
 * @param {number} selected
 * @returns {{ selected: number, anchor: { query: string, signature: string, key: unknown } }}
 */
export function resolveSelection(previous, rows, query, selected) {
  const next = anchorSelection(previous, rows, query, selected);
  if (next.selected >= rows.length) {
    return {
      selected: Math.max(0, rows.length - 1),
      anchor: next.anchor,
    };
  }
  return next;
}
