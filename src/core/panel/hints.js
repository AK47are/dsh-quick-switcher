/* Footer key hints. */

import React from "react";
import { Keycap } from "./rows.js";
import { formatHintKeys } from "./key-labels.js";

const h = React.createElement;

/**
 * Render one keycap group per hint.
 *
 * A hint's `keys` are declared as strings, and a chord such as `Shift+Enter`
 * expands into the platform's tokens: glyph keycaps on macOS, words plus a "+"
 * separator on Windows. Symbol keycaps carry the word their glyph stands for,
 * so a screen reader hears "Shift" instead of the arrow name.
 */
export function Hints({ hints, platform }) {
  return h(
    "div",
    { className: "dqs-hints" },
    hints.map((hint, index) =>
      h(
        "span",
        { className: "dqs-hint", key: index },
        ...formatHintKeys(hint.keys, platform).map((token, keyIndex) =>
          token.separator === true
            ? h(
                "span",
                { key: keyIndex, className: "dqs-key-sep", "aria-hidden": true },
                token.text,
              )
            : h(Keycap, { key: keyIndex, label: token.label }, token.text),
        ),
        h("span", null, hint.label),
      ),
    ),
  );
}
