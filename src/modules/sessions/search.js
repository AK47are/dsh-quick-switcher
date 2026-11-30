/* Session search: the shared matcher plus the id key each row shows. */

import { filterEntries } from "../../core/lib/search.js";
import { idKeyOf } from "./ids.js";

/**
 * Filter session entries, including the id key behind the row's short code.
 *
 * The id is one normalized string per entry, compared from its head rather
 * than as a fuzzy subsequence: a pasted full id, a bare uuid, the short code
 * and even its first character all share the same key, while a slice from the
 * middle must not hit. The query used to need four characters before the id
 * was considered, which left the list empty while the typed characters
 * visibly belonged to a session; any non-empty key prefix now counts.
 *
 * The hit stays secondary, so a title hit always leads, and it carries no
 * title highlight. An id that normalizes to nothing (for example the DSH
 * prefix alone) never matches, and `filterEntries` skips an empty needle
 * instead of prefix-matching every row.
 */
export function filterSessions(entries, query, options = {}) {
  const needle = idKeyOf(query);
  return filterEntries(entries, query, {
    ...options,
    prefixField: needle === "" ? null : { keyOf: (entry) => entry.idKey, needle },
  });
}
