/* File module: "@" searches the current session's workspace files. */

import { defineModule, prefixMatcher } from "../../core/module.js";
import { fuzzyMatch } from "../../core/lib/search.js";
import { locale } from "./locale.js";
import { fileAddress, normalizeLocation, splitFilePath, splitQuery } from "./path.js";
import { focusSidebarPane } from "./rightbar.js";
import { IGNORED_PATH } from "./shared.js";

/**
 * File-row modifiers owned by this module.
 *
 * A file row is one line: the name is the scan column and the location is the
 * credential that tells two same-named files apart. The row drops below the
 * two-line height so a page of results fits where the two-line shape made the
 * list scroll, and the location takes the tertiary color so it never competes
 * with a name that the query usually matched.
 */
const STYLE = `
.dqs-file-row {
  min-height: 36px;
}
.dqs-file-main {
  flex-direction: row;
  align-items: baseline;
  gap: 8px;
}
.dqs-file-main .dqs-title {
  flex: 0 1 auto;
  min-width: 0;
}
.dqs-file-main .dqs-meta {
  flex: 1 1 auto;
}
.dqs-file-location {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary);
  text-overflow: ellipsis;
  white-space: nowrap;
}
`;

/** A panel search runs on every keystroke; the Host index only needs the settled text. */
const DEBOUNCE_MS = 120;

/** Results are cheap to rebuild but the map would otherwise grow with every keystroke. */
const CACHE_LIMIT = 60;

/** Setting that decides whether candidates git ignores stay in the list. */
const SHOW_IGNORED_FIELD = "showIgnoredFiles";

function cacheKey(sessionId, query) {
  return `${sessionId}\u0000${query}`;
}

function trimCache(cache) {
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) return;
    cache.delete(oldest);
  }
}

/**
 * The text handed to the Host.
 *
 * The Host matches literally, so one stray space at either end would ask for a
 * path no file has. Every other list in the panel ignores whitespace, so the
 * ends are trimmed here rather than letting one keystroke empty this list.
 */
function queryOf(state) {
  return String(state?.filter ?? "").trim();
}

/** Canonical spelling for comparing a candidate path with git's answer. */
function normalizeCandidatePath(path) {
  return String(path ?? "").replace(/\\/g, "/");
}

/**
 * Ask the Host which candidates git ignores.
 *
 * The answer only filters rows the search already returned, so a failed check
 * must leave every row visible: hiding files on a broken answer would look
 * like a search bug. The caller turns `ok: false` into a note.
 */
async function ignoredPaths(sessionId, items, signal) {
  const paths = items
    .map((item) => normalizeCandidatePath(item?.path))
    .filter((path) => path !== "");
  if (paths.length === 0) return { ok: true, ignored: new Set() };
  try {
    const response = await fetch(IGNORED_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId, paths }),
      signal,
    });
    if (response.ok !== true) return { ok: false };
    const result = await response.json();
    if (result?.ok !== true) return { ok: false };
    return {
      ok: true,
      ignored: new Set((result.ignored ?? []).map(normalizeCandidatePath)),
    };
  } catch {
    // A cancelled check is not a failure the reader needs to see; the next
    // query replaces this one anyway.
    return { ok: false };
  }
}

/**
 * Mark the characters that explain why a row matched.
 *
 * The Host admits a row when the fragment hits the file name or any part of the
 * relative path, so the name gets the first try and the visible location the
 * second. A fragment spanning both, such as "srcapp" for "src/app.js", only
 * matches once the two read as one path again, so that case marks both fields.
 * The location arrives empty when the row does not display it, which keeps
 * marks off text the user cannot see.
 */
function markRow(location, name, fragment) {
  if (fragment === "") return { title: null, location: null };
  const nameHit = fuzzyMatch(name, fragment);
  if (nameHit !== null) {
    return { title: new Set(nameHit.positions), location: null };
  }
  if (location === "") return { title: null, location: null };
  const locationHit = fuzzyMatch(location, fragment);
  if (locationHit !== null) {
    return { title: null, location: new Set(locationHit.positions) };
  }
  const combined = `${location}/${name}`;
  const combinedHit = fuzzyMatch(combined, fragment);
  if (combinedHit === null) return { title: null, location: null };
  const title = new Set();
  const marks = new Set();
  for (const position of combinedHit.positions) {
    if (position < location.length) marks.add(position);
    else if (position > location.length) title.add(position - location.length - 1);
  }
  return {
    title: title.size === 0 ? null : title,
    location: marks.size === 0 ? null : marks,
  };
}

export default defineModule("files", (api) => {
  /**
   * Ask the Host for one page of candidates.
   *
   * The service is read by name on every call instead of being injected: a
   * profile without it then loses only the file mode's results, not the whole
   * switcher.
   */
  async function search(sessionId, query, signal) {
    const references = api.get("remote.fileReferences");
    if (references === undefined) {
      console.error("[dsh-quick-switcher] file reference Remote is unavailable");
      return { ok: false, reason: "fileReferences" };
    }
    try {
      const result = await references.list(sessionId, query, signal);
      if (signal?.aborted === true) return { ok: false };
      if (result?.ok === true) {
        return { ok: true, items: result.value ?? [] };
      }
      console.error("[dsh-quick-switcher] file search failed", result?.error);
      const code = result?.error?.code;
      const message = result?.error?.message;
      return {
        ok: false,
        reason: `${String(code ?? "rpc")}: ${String(message ?? "")}`.slice(0, 160),
      };
    } catch (error) {
      console.error("[dsh-quick-switcher] file search threw", error);
      return { ok: false, reason: String(error?.message ?? error).slice(0, 160) };
    }
  }

  function open(sessionId, path) {
    const sidebarRight = api.get("sidebarRight");
    if (sidebarRight === undefined) {
      throw new Error("dsh-quick-switcher: the right Sidebar is unavailable");
    }
    sidebarRight.openResource(fileAddress(sessionId, path));
  }

  return {
    apiVersion: 1,
    order: 50,
    labelKey: "filesTitle",
    descriptionKey: "filesDescription",
    entry: { seed: "@" },
    locale,
    settings: {
      labelKey: "filesTitle",
      groups: [
        {
          fields: [
            {
              id: SHOW_IGNORED_FIELD,
              type: "boolean",
              default: true,
              labelKey: "settingsShowIgnoredTitle",
              descriptionKey: "settingsShowIgnoredDescription",
              hintKey: "settingsShowIgnoredHint",
            },
          ],
        },
      ],
    },
    mount(panel) {
      /** Settled queries, keyed by session and filter text. */
      const cache = new Map();
      /** The one query currently waiting or in flight. */
      let pending = null;
      /** Mirrors the setting so the view and the key handler stay in step. */
      let showIgnored = api.settings.get(SHOW_IGNORED_FIELD) !== false;
      // A toggle from the settings page must reach an open panel: the cached
      // rows were filtered under the old rule, so they are dropped and the
      // view asks again.
      const stopSettings = api.settings.subscribe(() => {
        const next = api.settings.get(SHOW_IGNORED_FIELD) !== false;
        if (next === showIgnored) return;
        showIgnored = next;
        cache.clear();
        panel.notify();
      });

      function cancelPending() {
        if (pending === null) return;
        clearTimeout(pending.timer);
        pending.controller.abort();
        pending = null;
      }

      function settle(key, entry) {
        cache.set(key, entry);
        trimCache(cache);
        pending = null;
        panel.notify();
      }

      /**
       * Start the Host search for one query, unless it already settled or is
       * already in flight. A newer query aborts the older one so a slow index
       * build never lands after the caret has moved on.
       */
      function ensure(state) {
        if (state.sessionId === null) return;
        const query = queryOf(state);
        const key = cacheKey(state.sessionId, query);
        if (cache.has(key)) return;
        if (pending !== null && pending.key === key) return;
        cancelPending();
        if (api.get("remote.fileReferences") === undefined) {
          cache.set(key, { status: "error", reason: "search" });
          panel.notify();
          return;
        }
        const controller = new AbortController();
        const timer = setTimeout(() => {
          if (controller.signal.aborted) return;
          Promise.resolve()
            .then(() => search(state.sessionId, query, controller.signal))
            .then(async (result) => {
              if (controller.signal.aborted) return;
              if (result?.ok !== true) {
                settle(key, { status: "error", reason: result?.reason ?? null });
                return;
              }
              const items = Array.isArray(result.items) ? result.items : [];
              const files = items.filter((item) => item?.kind === "file");
              if (showIgnored || files.length === 0) {
                settle(key, { status: "ready", items, ignored: null, ignoreFailed: false });
                return;
              }
              // Paint the rows first; the git check only removes rows, so the
              // list can stay usable while the subprocess answers.
              cache.set(key, { status: "ready", items, ignored: null, ignoreFailed: false });
              trimCache(cache);
              panel.notify();
              const checked = await ignoredPaths(state.sessionId, files, controller.signal);
              if (controller.signal.aborted) return;
              const entry = cache.get(key);
              if (entry?.status === "ready") {
                cache.set(key, {
                  ...entry,
                  ignored: checked.ok ? checked.ignored : null,
                  ignoreFailed: !checked.ok,
                });
                trimCache(cache);
                panel.notify();
              }
              if (pending !== null && pending.key === key) pending = null;
            })
            .catch((error) => {
              if (controller.signal.aborted) return;
              settle(key, {
                status: "error",
                reason: String(error?.message ?? error).slice(0, 160),
              });
            });
        }, DEBOUNCE_MS);
        pending = { key, controller, timer };
      }

      function openCandidate(sessionId, path) {
        try {
          open(sessionId, path);
          return true;
        } catch (error) {
          console.error("[dsh-quick-switcher] file open failed", error);
          panel.setError(api.t("fileOpenFailed"));
          return false;
        }
      }

      /**
       * Project one file candidate to a row.
       *
       * The list is a file finder, not a directory browser: the Host returns
       * directories too and they are dropped before a row exists, so Enter,
       * Shift+Enter and the digit jump all mean "open this file". The location
       * trails the name on the same line and is left out when the query already
       * names that directory, which is every directory listing. Enter moves the
       * caret into the preview; Shift+Enter leaves it where the panel found it.
       */
      function fileRow(candidate, query, sessionId) {
        const path = String(candidate?.path ?? "");
        const { directory, name } = splitFilePath(path);
        const { directory: queryDirectory, fragment } = splitQuery(query);
        const location = normalizeLocation(directory);
        const isLocationShown =
          location !== "" && location !== normalizeLocation(queryDirectory);
        const marks = markRow(isLocationShown ? location : "", name, fragment);
        const row = {
          key: `file:${path}`,
          title: name,
          positions: marks.title,
          mainClassName: "dqs-file-main",
          className: "dqs-file-row",
        };
        if (isLocationShown) {
          row.meta = [
            {
              text: location,
              className: "dqs-file-location",
              positions: marks.location,
            },
          ];
        }
        row.run = () => {
          if (!openCandidate(sessionId, path)) return;
          // Enter is "show me this file": the caret follows the preview instead
          // of snapping back to the composer.
          panel.close({ restoreFocus: false });
          focusSidebarPane(globalThis.document, sessionId);
        };
        row.shiftRun = () => {
          if (!openCandidate(sessionId, path)) return;
          // Shift+Enter keeps the caret where the panel found it, so the next
          // query can be typed without clicking back into the composer.
          panel.close();
        };
        return row;
      }

      /**
       * Alt+I flips whether git-ignored candidates stay in the list.
       *
       * Alt is required because the query input owns every plain letter. The
       * physical key is the source of truth: on macOS Alt+I is a dead key for
       * another character, so `key` never spells "i" there; synthetic events
       * that omit `code` still fall back to the letter. The settings store
       * applies the new value synchronously, so the subscription above drops the
       * cached rows and the view asks again under the new rule.
       */
      function onListKeydown(event) {
        if (event?.repeat === true) return false;
        if (event?.altKey !== true) return false;
        if (event.shiftKey === true || event.ctrlKey === true || event.metaKey === true) {
          return false;
        }
        const code = typeof event.code === "string" ? event.code : "";
        if (code !== "") {
          if (code !== "KeyI") return false;
        } else {
          const key = typeof event.key === "string" ? event.key.toLowerCase() : "";
          if (key !== "i") return false;
        }
        api.settings.set(SHOW_IGNORED_FIELD, !showIgnored);
        return true;
      }

      function view(state) {
        const query = queryOf(state);
        const key = state.sessionId === null ? null : cacheKey(state.sessionId, query);
        const entry = key === null ? undefined : cache.get(key);
        const items =
          entry?.status === "ready" && Array.isArray(entry.items) ? entry.items : [];
        // Only a settled check can hide rows: a failed one keeps every row so a
        // broken filter never looks like an empty result.
        const ignored = !showIgnored && entry?.ignored instanceof Set ? entry.ignored : null;
        const allFiles = items.filter((candidate) => candidate?.kind === "file");
        // Inside a directory the Host also admits a row because the fragment
        // appears in the directory name. The location is hidden for that query,
        // so keep only files whose own name matches; otherwise a row would show
        // up with nothing explaining why it matched.
        const { directory: queryDirectory, fragment } = splitQuery(query);
        const files =
          queryDirectory !== "" && fragment !== ""
            ? allFiles.filter(
                (candidate) =>
                  fuzzyMatch(splitFilePath(candidate?.path).name, fragment) !== null,
              )
            : allFiles;
        const visible =
          ignored === null
            ? files
            : files.filter(
                (candidate) => !ignored.has(normalizeCandidatePath(candidate?.path)),
              );
        const rows = visible.map((candidate) => fileRow(candidate, query, state.sessionId));

        let emptyText = null;
        if (state.sessionId === null) emptyText = api.t("filesNoSession");
        else if (entry === undefined) emptyText = api.t("filesLoading");
        else if (entry.status === "error") {
          emptyText = entry.reason
            ? api.t("filesFailedWithReason", { reason: entry.reason })
            : api.t("filesFailed");
        } else if (rows.length === 0) {
          // A listing ranks directories before files, so the twenty results can
          // hold nothing but folders while the files sit one level down. Saying
          // "no matching files" there would be a lie, and "the folder holds no
          // files" would be a guess.
          if (items.length === 0) emptyText = api.t("filesEmpty");
          else if (files.length === 0) emptyText = api.t("filesOnlyDirectories");
          else emptyText = api.t("filesAllIgnored");
        }

        const ignoreFailed = !showIgnored && entry?.ignoreFailed === true;

        return {
          placeholder: api.t("placeholderFiles"),
          searchAria: api.t("searchAriaFiles"),
          listLabel: api.t("listLabelFiles"),
          rows,
          keydown: onListKeydown,
          emptyText,
          note: ignoreFailed ? api.t("filesIgnoredUnavailable") : null,
          hints: [
            { keys: ["Enter"], label: api.t("hintFilesOpen") },
            { keys: ["Shift+Enter"], label: api.t("hintFilesPreview") },
            {
              keys: ["Alt+I"],
              label: api.t(showIgnored ? "hintHideIgnored" : "hintShowIgnored"),
            },
            { keys: ["Esc"], label: api.t("hintClose") },
          ],
          count:
            entry?.status === "ready" ? api.t("countFiles", { count: rows.length }) : "",
          load() {
            ensure(state);
          },
        };
      }

      return {
        styles: [STYLE],
        matchers: [
          prefixMatcher("@", {
            id: "files",
            priority: 10,
            map: (filter, context) => ({ filter, sessionId: context.currentSessionId }),
            view,
          }),
        ],
        dispose() {
          cancelPending();
          cache.clear();
          stopSettings();
        },
      };
    },
  };
});
