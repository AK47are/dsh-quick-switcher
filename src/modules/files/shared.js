/* Protocol shared by the file mode's client half and its host half. */

/** POST route that answers which candidates git ignores. */
export const IGNORED_PATH = "/dsh-quick-switcher/files/ignored";

/** One check carries the candidates of one settled query, never more. */
export const MAX_IGNORE_PATHS = 200;

/** Bound for one workspace-relative candidate path. */
export const MAX_PATH_CHARS = 4096;
