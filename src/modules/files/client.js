/* File module: "@" searches the current session's workspace files. */

import { defineModule, prefixMatcher } from "../../core/module.js";
import { fuzzyMatch } from "../../core/lib/search.js";
import { locale } from "./locale.js";
import { fileAddress, normalizeLocation, splitFilePath, splitQuery } from "./path.js";
import { focusSidebarPane } from "./rightbar.js";

/** A panel search runs on every keystroke; the Host index only needs the settled text. */
const DEBOUNCE_MS = 120;

/** Results are cheap to rebuild but the map would otherwise grow with every keystroke. */
const CACHE_LIMIT = 60;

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
    mount(panel) {
      /** Settled queries, keyed by session and filter text. */
      const cache = new Map();
      /** The one query currently waiting or in flight. */
      let pending = null;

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
            .then((result) => {
              if (controller.signal.aborted) return;
              settle(
                key,
                result?.ok === true
                  ? { status: "ready", items: result.items ?? [] }
                  : { status: "error", reason: result?.reason ?? null },
              );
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
       * names that directory, which is every directory listing. Enter leaves
       * the caret where the panel found it, Shift+Enter moves it into the
       * preview.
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
          panel.close();
        };
        row.shiftRun = () => {
          if (!openCandidate(sessionId, path)) return;
          // Skipping focus restoration keeps the panel from yanking the caret
          // back to the composer while the Sidebar column is opening.
          panel.close({ restoreFocus: false });
          focusSidebarPane(globalThis.document, sessionId);
        };
        return row;
      }

      function view(state) {
        const query = queryOf(state);
        const key = state.sessionId === null ? null : cacheKey(state.sessionId, query);
        const entry = key === null ? undefined : cache.get(key);
        const items =
          entry?.status === "ready" && Array.isArray(entry.items) ? entry.items : [];
        const rows = items
          .filter((candidate) => candidate?.kind === "file")
          .map((candidate) => fileRow(candidate, query, state.sessionId));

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
          emptyText =
            items.length === 0 ? api.t("filesEmpty") : api.t("filesOnlyDirectories");
        }

        return {
          placeholder: api.t("placeholderFiles"),
          searchAria: api.t("searchAriaFiles"),
          listLabel: api.t("listLabelFiles"),
          rows,
          emptyText,
          note: null,
          hints: [
            { keys: ["Enter"], label: api.t("hintFilesOpen") },
            { keys: ["Shift+Enter"], label: api.t("hintFilesPreview") },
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
        },
      };
    },
  };
});
