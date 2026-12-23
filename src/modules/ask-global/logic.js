/* Side-question records projection, filtering, and view. */

import { cleanTitle, lastPathSegment, relativeTime } from "../../core/lib/format.js";
import { filterEntries } from "../../core/lib/search.js";

/**
 * Compatibility marks shared with the single-mark ask trigger by contract.
 *
 * Modules do not import each other's code. Both lists keep their own copy of
 * this small Unicode set, and the manifest contract test checks that every
 * mark whose NFKC form is "?" is present in both.
 */
export const ASK_RECORDS_TRIGGERS = Object.freeze([
  "?",
  "\uFF1F",
  "\uFE56",
  "\uFE16",
]);

/** Every ordered pair of compatibility marks accepted as the leading trigger. */
export const ASK_RECORDS_PREFIXES = Object.freeze(
  ASK_RECORDS_TRIGGERS.flatMap((first) =>
    ASK_RECORDS_TRIGGERS.map((second) => `${first}${second}`),
  ),
);

const STATUS_LABEL_KEYS = Object.freeze({
  running: "askStatusRunning",
  aborted: "askStatusAborted",
  error: "askStatusError",
});

function statusLabelKey(record) {
  return STATUS_LABEL_KEYS[record?.status] ?? null;
}

function askRecordTitle(record) {
  if (record === null || typeof record !== "object") return "";
  const first = Array.isArray(record.history) ? record.history[0] : null;
  if (
    first !== null &&
    typeof first === "object" &&
    typeof first.question === "string" &&
    first.question !== ""
  ) {
    return first.question;
  }
  return typeof record.question === "string" ? record.question : "";
}

/**
 * Summarize only the record fields the global list renders.
 *
 * The shell calls the view on every store notification, including answer and
 * reasoning chunks that never reach this list. Comparing this signature lets a
 * render tell a structural change (new row, title, order, status) from a
 * content-only stream update, so it does not request the full host list again
 * just because an answer grew.
 */
function recordsListSignature(records) {
  let text = "";
  for (const record of records) {
    if (record === null || typeof record !== "object") continue;
    const id = typeof record.id === "string" ? record.id : "";
    const sessionId = typeof record.sessionId === "string" ? record.sessionId : "";
    const status = typeof record.status === "string" ? record.status : "";
    const startedAt = typeof record.startedAt === "number" ? String(record.startedAt) : "";
    const title = askRecordTitle(record);
    text += `${id.length}:${id}|${sessionId.length}:${sessionId}`;
    text += `|${status.length}:${status}|${startedAt.length}:${startedAt}`;
    text += `|${title.length}:${title}\n`;
  }
  return text;
}

/** Match the session row's visible short code without importing that module. */
function shortIdOf(value) {
  const text = String(value ?? "")
    .trim()
    .toLocaleLowerCase();
  const bare = text.startsWith("session-") ? text.slice("session-".length) : text;
  const key = bare.replace(/[\s-]+/gu, "");
  return key === "" ? "" : key.slice(0, 8);
}

/**
 * Order visible records with running work first, then newest current round.
 *
 * A side question moves to the running group during a follow-up and returns to
 * the settled group when it finishes. The started time is that of the current
 * round, which is also the time shown on the row, so the order is readable from
 * the list without consulting the host.
 */
function compareEntries(left, right) {
  if (left.isRunning !== right.isRunning) return left.isRunning ? -1 : 1;
  if (left.startedAt !== right.startedAt) return right.startedAt - left.startedAt;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function isRecordObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Resolve the confirmed archive set, or null when archive status is unknown.
 *
 * DSH publishes a full Workspace snapshot before its baseline arrives, with
 * phase "pending", state "loading", and an empty archivedSessionIds array.
 * That placeholder cannot prove which sessions are archived, so every record
 * stays hidden until a ready snapshot supplies the complete archive set.
 * Reconnecting also restores "loading" while keeping the previous baseline,
 * and a failed stream leaves state "error"; both stay closed until a ready
 * baseline confirms archive status again. Snapshots without lifecycle fields
 * still count when they carry the archive array, keeping plain fixtures and
 * older snapshots without readiness signals usable.
 */
function confirmedArchivedSessionIds(workspaces) {
  if (!isRecordObject(workspaces)) return null;
  if (!Array.isArray(workspaces.archivedSessionIds)) return null;
  if (workspaces.phase !== undefined && workspaces.phase !== "ready") return null;
  if (workspaces.state !== undefined && workspaces.state !== "idle") return null;
  return new Set(workspaces.archivedSessionIds);
}

/** Match the sessions list's top-level rule without importing that module. */
function isVisibleTopLevelSession(session) {
  return !session.blank && !session.parentId && session.origin !== "subagent";
}

/**
 * Project host records onto sources DSH can currently open.
 *
 * A record has no workspace or title of its own beyond the first question.
 * Both come from the live session and workspace snapshots so renames show up
 * without rewriting stored records. Archived sessions are dropped because DSH
 * refuses to open them directly; unarchiving makes their records reappear on
 * the next snapshot. Missing sessions are dropped for the same reason. Only
 * top-level sessions are openable destinations: blank drafts, children with a
 * parent id, and subagent-origin rows stay hidden even though the host keeps
 * them in `byId`, which also drops every descendant of an archived parent
 * without relying on the child appearing in the archive set itself. Archive
 * status must be confirmed before any row is shown.
 */
export function projectAskRecords(records, originSnapshot) {
  const list = Array.isArray(records) ? records : [];
  const byId = originSnapshot?.sessions?.byId;
  if (!isRecordObject(byId)) return [];
  const archived = confirmedArchivedSessionIds(originSnapshot?.workspaces);
  if (archived === null) return [];
  const workspaceBySession = new Map();
  const workspaces = Array.isArray(originSnapshot.workspaces.items)
    ? originSnapshot.workspaces.items
    : [];
  for (const workspace of workspaces) {
    if (workspace === null || workspace === undefined || typeof workspace !== "object") continue;
    const workspaceId = String(workspace.workspaceId ?? "");
    const path = String(workspace.path ?? "");
    const title = cleanTitle(
      workspace.title || lastPathSegment(path, ""),
      path || workspaceId,
    );
    for (const sessionId of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
      if (!workspaceBySession.has(sessionId)) workspaceBySession.set(sessionId, { title, path });
    }
  }

  const entries = [];
  for (const record of list) {
    const sessionId = typeof record?.sessionId === "string" ? record.sessionId : "";
    if (sessionId === "" || archived.has(sessionId)) continue;
    if (!Object.hasOwn(byId, sessionId)) continue;
    const session = byId[sessionId];
    if (!isRecordObject(session)) continue;
    if (!isVisibleTopLevelSession(session)) continue;
    const shortId = shortIdOf(sessionId);
    const title = askRecordTitle(record);
    const sessionTitle = cleanTitle(session.displayTitle || session.title, shortId);
    const workspace = workspaceBySession.get(sessionId) ?? null;
    const workspaceTitle = workspace?.title ?? "";
    const workspacePath = workspace?.path ?? "";
    entries.push({
      id: record.id,
      record,
      title,
      titleLower: title.toLocaleLowerCase(),
      metaLower: `${workspaceTitle} ${workspacePath} ${sessionTitle} ${sessionId}`.toLocaleLowerCase(),
      workspaceTitle,
      sessionTitle,
      sessionId,
      startedAt:
        typeof record.startedAt === "number" && Number.isFinite(record.startedAt)
          ? record.startedAt
          : 0,
      isRunning: record.status === "running",
    });
  }
  entries.sort(compareEntries);
  return entries;
}

/**
 * Filter records without letting fuzzy scores override the list's own order.
 *
 * The shared matcher still decides which rows match and supplies title
 * highlights. Running work stays first and each group keeps the newest round
 * first, so typing a filter never hides an active task below an old answer.
 */
export function filterAskRecords(entries, query) {
  const matched = filterEntries(entries, query, { limit: Math.max(entries.length, 1) });
  matched.sort((left, right) => compareEntries(left.entry, right.entry));
  return matched;
}

/**
 * Build the records view from the shared ask runtime and live origin data.
 *
 * Rows only exist while the side-question module is mounted and its runtime is
 * published. A missing runtime means that module is switched off, so the view
 * keeps the `??` query and explains why there is nothing to show. This mirrors
 * the settings warning without adding a dependency interlock to the registry.
 */
export function createAskRecordsView({ api, runtimeShared, originsShared }) {
  const fallbackPanel = {};
  const gates = new WeakMap();

  function gateFor(panel) {
    const key = panel !== null && typeof panel === "object" ? panel : fallbackPanel;
    let gate = gates.get(key);
    if (gate === undefined) {
      gate = { runtime: null, signature: null, needsRefresh: true };
      gates.set(key, gate);
    }
    return gate;
  }

  function openEntry(runtime, entry, panel) {
    panel.setError(null);
    try {
      const result = api.services.uiWorkspace.openSession(entry.sessionId);
      if (result !== null && typeof result === "object" && typeof result.then === "function") {
        result.then(
          () => {
            if (runtimeShared.getSnapshot() !== runtime) return;
            try {
              if (runtime.openRecord(entry.id) === false) {
                panel.setError(api.t("askRecordsOpenFailed"));
              }
            } catch {
              panel.setError(api.t("askRecordsOpenFailed"));
            }
          },
          () => panel.setError(api.t("openFailed")),
        );
        return;
      }
    } catch {
      panel.setError(api.t("openFailed"));
      return;
    }
    try {
      if (runtime.openRecord(entry.id) === false) {
        panel.setError(api.t("askRecordsOpenFailed"));
      }
    } catch {
      panel.setError(api.t("askRecordsOpenFailed"));
    }
  }

  function askRecordsView(state, panel) {
    const filter = typeof state?.filter === "string" ? state.filter : "";
    const hasFilter = filter.trim() !== "";
    const closeHint = { keys: ["Esc"], label: api.t("hintClose") };
    const base = {
      placeholder: api.t("placeholderAskRecords"),
      searchAria: api.t("searchAriaAskRecords"),
      listLabel: api.t("listLabelAskRecords"),
    };
    const gate = gateFor(panel);
    const runtime = runtimeShared.getSnapshot();
    if (
      runtime === null ||
      runtime === undefined ||
      typeof runtime !== "object" ||
      typeof runtime.openRecord !== "function" ||
      runtime.store === null ||
      runtime.store === undefined ||
      typeof runtime.store.records !== "function"
    ) {
      gate.runtime = null;
      gate.signature = null;
      gate.needsRefresh = true;
      return {
        ...base,
        rows: [],
        emptyText: api.t("askRecordsModuleOff"),
        note: null,
        hints: [closeHint],
        count: api.t("countAskRecords", { count: 0 }),
      };
    }

    // Refresh on entering the view, after leaving and coming back, when the
    // runtime is replaced, or when the rows this list shows actually changed.
    // Streaming answer chunks only change hidden fields, so a render caused by
    // them leaves the signature untouched and does not poll the host.
    const currentRecords = runtime.store.records();
    const signature = recordsListSignature(currentRecords);
    const shouldRefresh =
      gate.needsRefresh || gate.runtime !== runtime || gate.signature !== signature;
    if (shouldRefresh) {
      gate.needsRefresh = false;
      gate.runtime = runtime;
      gate.signature = signature;
      runtime.store.ensureAll?.();
    }
    const records = shouldRefresh ? runtime.store.records() : currentRecords;
    const entries = projectAskRecords(records, originsShared.getSnapshot());
    const matched = filterAskRecords(entries, filter);
    const rows = matched.map(({ entry, positions }) => {
      const meta = [
        {
          text:
            entry.workspaceTitle === ""
              ? api.t("askRecordsUnknownWorkspace")
              : entry.workspaceTitle,
          className: "dqs-ask-records-workspace",
        },
        { text: entry.sessionTitle, className: "dqs-ask-records-session" },
      ];
      const time = relativeTime(entry.startedAt, api.t, panel.now);
      if (time !== "") meta.push({ text: time, className: "dqs-time" });
      const labelKey = statusLabelKey(entry.record);
      return {
        key: `ag:${entry.id}`,
        title: entry.title,
        positions,
        meta,
        badge: labelKey === null ? null : api.t(labelKey),
        run() {
          openEntry(runtime, entry, panel);
        },
      };
    });
    const running = entries.filter((entry) => entry.isRunning).length;
    let emptyText = null;
    if (rows.length === 0) {
      emptyText = hasFilter
        ? api.t("emptyAskRecordsFiltered")
        : api.t("emptyAskRecords");
    }
    return {
      ...base,
      rows,
      emptyText,
      note:
        running > 0 && !hasFilter
          ? api.t("askRecordsRunningNote", { count: running })
          : null,
      hints:
        rows.length > 0
          ? [{ keys: ["Enter"], label: api.t("hintAskRecordsOpen") }, closeHint]
          : [closeHint],
      count: api.t("countAskRecords", { count: rows.length }),
    };
  }

  askRecordsView.leave = (panel) => {
    const key = panel !== null && typeof panel === "object" ? panel : fallbackPanel;
    const gate = gates.get(key);
    if (gate !== undefined) gate.needsRefresh = true;
  };
  return askRecordsView;
}
