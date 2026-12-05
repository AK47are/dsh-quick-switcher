/**
 * The mode triggers an empty panel can still enter.
 *
 * The empty-state sentence names the seeds of every enabled module that
 * declares an entry, in a fixed reading order. Deriving the list here keeps a
 * new module from needing an edit to the core copy, and skipping disabled
 * modules means the sentence never advertises a trigger that no matcher claims.
 */

/** The order the built-in modes read best in; unknown seeds follow in registry order. */
const DISPLAY_ORDER = new Map(
  ["+", "=", ">", "#", "@", "!", "~", "?"].map((seed, index) => [seed, index]),
);

/**
 * @param {Array<{ id?: string, isEnabled?: boolean, entry?: { seed?: unknown } | null }>} modules
 * @returns {string[]} non-empty entry seeds, duplicates removed
 */
export function modeSeedsOf(modules) {
  const seeds = [];
  for (const module of modules) {
    if (module?.isEnabled === false) continue;
    const seed = module?.entry?.seed;
    if (typeof seed !== "string" || seed === "") continue;
    if (!seeds.includes(seed)) seeds.push(seed);
  }
  const rank = (seed) => DISPLAY_ORDER.get(seed) ?? Number.MAX_SAFE_INTEGER;
  seeds.sort((left, right) => rank(left) - rank(right));
  return seeds;
}
