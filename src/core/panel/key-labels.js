/* Platform-native key labels shared by the footer hints and the jump chip. */

/**
 * Expand the key labels a module declares into renderable tokens.
 *
 * The modifier table mirrors DSH's `presentBinding` so the panel never shows a
 * second key notation: macOS prints the glyphs, Windows and Linux keep words,
 * and only Windows inserts a "+" token between them. The formatter takes the
 * free-form strings modules declare in `hints` rather than keyboard bindings,
 * because those hints also name mode triggers such as "+" that are not
 * bindings. A string is a chord only when it starts with a known modifier
 * followed by "+"; everything else stays one keycap.
 *
 * Key names are displayed as written, so a module should use DSH's spelling
 * (`Enter`, `Esc`, `Tab`, `↑`). The `label` on a token is the word a screen
 * reader should say for a glyph; word tokens need none because their text is
 * already the word. The visible word for Control is "Ctrl", while the screen
 * reader word is "Control", matching DSH's own split.
 */

const MODIFIERS = new Map([
  ["control", { macos: "⌃", word: "Ctrl", aria: "Control" }],
  ["alt", { macos: "⌥", word: "Alt", aria: "Alt" }],
  ["shift", { macos: "⇧", word: "Shift", aria: "Shift" }],
  ["meta", { macos: "⌘", word: "Meta", aria: "Meta" }],
]);

/** DSH's presentation order, so a chord never depends on how it was written. */
const MODIFIER_ORDER = ["control", "alt", "shift", "meta"];

const MODIFIER_ALIASES = new Map([
  ["control", "control"],
  ["ctrl", "control"],
  ["alt", "alt"],
  ["option", "alt"],
  ["shift", "shift"],
  ["meta", "meta"],
  ["cmd", "meta"],
  ["command", "meta"],
]);

/**
 * Split `Modifier+Key` into canonical modifiers and the literal key name.
 *
 * Parsing stops at the first part that is not a modifier alias, so a key name
 * may itself contain "+" (`Ctrl++` is Control plus the plus key). A string with
 * no leading modifier is not a chord, which keeps the "+" mode trigger a single
 * keycap.
 *
 * @param {string} value - one declared key label.
 * @returns {{ modifiers: string[], key: string } | null}
 */
function parseChord(value) {
  const parts = value.split("+");
  if (parts.length < 2) return null;
  const seen = new Set();
  let index = 0;
  while (index < parts.length - 1) {
    const modifier = MODIFIER_ALIASES.get(parts[index].toLowerCase());
    if (modifier === undefined) break;
    seen.add(modifier);
    index += 1;
  }
  if (seen.size === 0) return null;
  const key = parts.slice(index).join("+");
  if (key === "") return null;
  return {
    modifiers: MODIFIER_ORDER.filter((name) => seen.has(name)),
    key,
  };
}

/**
 * Expand one declared key label into tokens.
 *
 * A token is either a key (`{ text, label? }`) or the Windows separator
 * (`{ text: "+", separator: true }`). The separator is punctuation, not a key,
 * so the renderer must keep it out of the keycap styling.
 *
 * @param {string} value - one entry from a hint's `keys`.
 * @param {"windows"|"macos"|"linux"|undefined} platform - receiving device.
 * @returns {Array<{ text: string, label?: string, separator?: true }>}
 */
export function formatKeyTokens(value, platform) {
  if (typeof value !== "string" || value === "") return [];
  const chord = parseChord(value);
  if (chord === null) return [{ text: value }];
  const modifiers = chord.modifiers.map((name) => {
    const modifier = MODIFIERS.get(name);
    return platform === "macos"
      ? { text: modifier.macos, label: modifier.aria }
      : { text: modifier.word };
  });
  const tokens = [...modifiers, { text: chord.key }];
  if (platform !== "windows") return tokens;
  return tokens.flatMap((token, index) =>
    index === 0 ? [token] : [{ text: "+", separator: true }, token],
  );
}

/** Expand every declared key of one hint, in declaration order. */
export function formatHintKeys(keys, platform) {
  if (!Array.isArray(keys)) return [];
  return keys.flatMap((key) => formatKeyTokens(key, platform));
}
