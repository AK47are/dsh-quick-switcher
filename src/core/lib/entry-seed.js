/**
 * Resolve the query one module entry opens with.
 *
 * A module declares a static seed for its command and for the empty-state
 * trigger sentence, but a landing query may depend on state that only exists
 * when the panel opens (the current workspace). The optional `seedOf` resolver
 * runs at that moment; the static seed stays authoritative for validation and
 * for the sentence, so a resolver that throws or returns a non-string must not
 * be able to break opening the panel. It falls back to the static seed instead.
 *
 * @param {{ seed?: unknown, seedOf?: unknown } | null | undefined} entry
 * @param {{ error?: Function }} [log]
 * @returns {string}
 */
export function resolveEntrySeed(entry, log) {
  const fallback = typeof entry?.seed === "string" ? entry.seed : "";
  if (typeof entry?.seedOf !== "function") return fallback;
  try {
    const seed = entry.seedOf();
    return typeof seed === "string" ? seed : fallback;
  } catch (error) {
    log?.error?.("[dsh-quick-switcher] entry seedOf failed", error);
    return fallback;
  }
}
