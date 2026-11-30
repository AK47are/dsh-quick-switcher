/* Canonical form of a session id, used by the row projection and the search. */

/** Length of the short code the session row shows next to the time. */
export const SHORT_ID_LENGTH = 8;

/**
 * The comparison key of one session id.
 *
 * The id arrives as `session-<uuid>`, but the part a user copies from a row or
 * a log is the uuid, and people paste it with or without hyphens. Dropping the
 * prefix and every hyphen therefore lets a full copy, a bare uuid, and the
 * visible short code share one prefix comparison. An id without the DSH prefix
 * keeps its own characters, so custom ids still key on themselves.
 */
export function idKeyOf(value) {
  const text = String(value ?? "")
    .trim()
    .toLocaleLowerCase();
  const bare = text.startsWith("session-") ? text.slice("session-".length) : text;
  return bare.replace(/[\s-]+/gu, "");
}

/**
 * The short code displayed under a session title.
 *
 * Every non-empty key is searchable from its first character, so every key
 * gets a code: the row can then be compared against a copied id or the
 * fragment that just found it. An id that normalizes to nothing (for example
 * `session-` alone) renders no code instead of an empty chip, and a key
 * shorter than the code length shows as itself.
 */
export function shortIdOf(value) {
  const key = idKeyOf(value);
  return key === "" ? "" : key.slice(0, SHORT_ID_LENGTH);
}
