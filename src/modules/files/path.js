/* Pure shapes for the "@" file mode: paths, queries, locations and file addresses. */

/**
 * Split a workspace-relative path into its parent directory and final name.
 *
 * The Host search hands back "/"-separated paths. Backslashes are normalized
 * because a user can paste a Windows path into the query, and a trailing
 * separator is dropped so a directory candidate named "src/" still reads as
 * "src". A path without a separator has no directory part.
 */
export function splitFilePath(path) {
  const normalized = String(path ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "");
  const slash = normalized.lastIndexOf("/");
  if (slash < 0) return { directory: "", name: normalized };
  return {
    directory: normalized.slice(0, slash),
    name: normalized.slice(slash + 1),
  };
}

/**
 * Canonical form of a parent directory for both display and comparison.
 *
 * The Host prefixes a directory listing's candidates with the query text
 * verbatim, so the same directory can arrive as "src", "./src" or "src/" and
 * still mean one place. Stripping the leading "./" and trailing separators
 * makes two spellings of one directory compare equal and keeps a listing from
 * showing the separator it was queried by.
 */
export function normalizeLocation(directory) {
  return String(directory ?? "")
    .replace(/\\/g, "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/\/+$/, "");
}

/**
 * Split a query into the directory it names and the text after the last
 * separator.
 *
 * The Host reads a query with a separator as a directory listing and ranks that
 * directory's children by the trailing text, so the fragment is the only part a
 * row can honestly highlight. A trailing separator must survive: it is what
 * asks the Host to list a directory, so "@src/" names "src" with an empty
 * fragment while "@src" names no directory at all.
 */
export function splitQuery(query) {
  const normalized = String(query ?? "").replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  if (slash < 0) return { directory: "", fragment: normalized };
  return {
    directory: normalized.slice(0, slash).replace(/\/+$/, ""),
    fragment: normalized.slice(slash + 1),
  };
}

/**
 * Encode one path segment the way the document preview decodes it.
 *
 * `encodeURIComponent` leaves nothing ambiguous except the colon, which the
 * DSH address grammar keeps literal so a Windows drive letter stays readable.
 */
function encodeSegment(segment) {
  return encodeURIComponent(segment).replace(/%3A/gi, ":");
}

/**
 * Build the address the right Sidebar uses to read one file through a Session.
 *
 * The Session id is the read authority: the preview resolves the workspace
 * relative path against that Session's working directory, so the panel never
 * needs the absolute path. Leading "./" prefixes and empty segments are
 * dropped to match the address grammar the preview parses.
 */
export function fileAddress(sessionId, path) {
  const normalized = String(path ?? "")
    .replace(/\\/g, "/")
    .replace(/^(?:\.\/)+/, "");
  const segments = normalized.split("/").filter((segment) => segment !== "");
  return `dsh-resource://file/session/${encodeSegment(String(sessionId))}/${segments
    .map(encodeSegment)
    .join("/")}`;
}
