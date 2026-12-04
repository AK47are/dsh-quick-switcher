/* Workspace module: the "+" list and the scoped session list. */

import { defineModule } from "../../core/module.js";
import { parentWithSeparator } from "../../core/lib/paths.js";
import { filterEntries } from "../../core/lib/search.js";
import { locale } from "./locale.js";

/**
 * Match a scoped query against the known workspace titles.
 *
 * The token is `+` plus the full title plus one space. Titles may contain
 * spaces, so the longest matching title wins; a title without the trailing
 * space never opens a scope, which keeps ordinary typing in the workspace list
 * from flipping the list underneath the caret.
 */
function matchScopeTitle(text, workspaces) {
  const candidates = workspaces.filter((workspace) => {
    const { title } = workspace;
    if (text.length <= title.length) return false;
    if (text[title.length] !== " ") return false;
    return text.slice(0, title.length).toLocaleLowerCase() === title.toLocaleLowerCase();
  });
  if (candidates.length === 0) return null;
  return candidates.reduce((best, next) => (next.title.length > best.title.length ? next : best));
}

const OPEN_CURRENT_FIELD = "openInCurrentWorkspace";

export default defineModule("workspaces", (api) => {
  // The session list and its workspace grouping are owned by the sessions
  // module; this module only reads the projection another module published.
  const shared = api.shared.store("session-data");

  /**
   * The workspace the next open should land in, kept until the query leaves
   * the token.
   *
   * Entering a scope by hand or from the list resolves by title, which cannot
   * tell two equal titles apart. The list already pins the id it entered; the
   * mode command has no row to remember, so its seed resolves the id here and
   * the matcher reuses it for that exact query.
   */
  let pendingSeed = null;

  /**
   * The query the workspace mode command opens with.
   *
   * The current workspace comes from the published session snapshot rather
   * than DSH services, so the token always names a row the list can render; a
   * snapshot without one (sessions module off, first render, no retained
   * session, ungrouped session) keeps the static workspace list.
   */
  function currentWorkspaceSeed() {
    // A previous command may have parked a workspace that never opened.
    pendingSeed = null;
    if (api.settings.get(OPEN_CURRENT_FIELD) === false) return "+";
    const data = shared.getSnapshot();
    const workspaceId = data?.retainedWorkspaceId;
    if (typeof workspaceId !== "string" || workspaceId === "") return "+";
    const workspace = (data?.workspaceRows ?? []).find((row) => row.workspaceId === workspaceId);
    if (workspace === undefined || typeof workspace.title !== "string" || workspace.title === "") {
      return "+";
    }
    const token = `+${workspace.title} `;
    pendingSeed = { workspaceId, token };
    return token;
  }

  function startSession(panel, workspaceId) {
    try {
      const result = api.services.uiWorkspace.startSession(workspaceId);
      if (result !== null && typeof result === "object" && typeof result.catch === "function") {
        result.catch(() => panel.setError(api.t("createFailed")));
      }
      panel.close({ restoreFocus: false });
      return true;
    } catch {
      panel.setError(api.t("createFailed"));
      return false;
    }
  }

  return {
    apiVersion: 1,
    order: 20,
    labelKey: "workspacesTitle",
    descriptionKey: "workspacesDescription",
    // The workspace list renders rows the sessions module publishes, so its
    // switch row warns when that module is off even though no import connects them.
    dependencies: ["sessions"],
    // The static seed stays "+" for the empty-state trigger sentence and as the
    // fallback; the resolver lands the command in the current workspace.
    entry: { seed: "+", seedOf: currentWorkspaceSeed },
    locale,
    // Default on: the command is the explicit way into workspace browsing, and
    // the workspace list is still one deleted scope token away. The switch lives
    // on this module because the landing it controls belongs to this mode.
    settings: {
      labelKey: "workspacesTitle",
      groups: [
        {
          fields: [
            {
              id: OPEN_CURRENT_FIELD,
              type: "boolean",
              default: true,
              labelKey: "settingsOpenCurrentWorkspaceTitle",
              descriptionKey: "settingsOpenCurrentWorkspaceDescription",
              hintKey: "settingsOpenCurrentWorkspaceHint",
            },
          ],
        },
      ],
    },
    mount(panel) {
      // Enter remembers the exact workspace id, so two workspaces that share a
      // title stay unambiguous while the user keeps editing the filter.
      let pinned = null;
      // Tab completion is a one-shot list state: the filled title must stay in
      // the workspace list even when the same text also parses as a shorter
      // title plus a filter. Any later query clears it.
      let completedQuery = null;
      const unsubscribe = shared.subscribe(() => panel.notify());

      function snapshot() {
        const data = shared.getSnapshot();
        return {
          workspaceRows: data?.workspaceRows ?? [],
          rowFor: data?.rowFor ?? null,
          // The scope list filters session entries, so it borrows the session
          // module's id rule instead of importing that module.
          filterSessions: data?.filterSessions ?? null,
        };
      }

      function remember(workspace) {
        const token = `+${workspace.title} `;
        pinned = { workspaceId: workspace.workspaceId, token };
        return token;
      }

      /**
       * The caret starts on the create row.
       *
       * The scope list has no previous-session anchor. The current session is
       * usually the one the user just came from: selecting it made Enter a
       * no-op, while selecting the first session was arbitrary. The create row
       * is the only fixed row here, so it is the predictable start.
       */
      function scopeStartKey(workspace) {
        return `c:${workspace.workspaceId}`;
      }

      /**
       * Tab fills the highlighted title without opening the scope.
       *
       * Completion stops before the trailing space: that space is the scope
       * marker, so adding it would make Tab the same navigation as Enter. The
       * workspace list and its highlighted row stay put; Enter or a typed space
       * then opens the scope.
       */
      function onListKeydown(event, _panel, row) {
        if (event?.key !== "Tab") return false;
        if (
          event.shiftKey === true ||
          event.altKey === true ||
          event.ctrlKey === true ||
          event.metaKey === true
        ) {
          return false;
        }
        if (row === null || row === undefined || typeof row.completeTitle !== "function") {
          return false;
        }
        row.completeTitle();
        return true;
      }

      function listView(parsed, panel) {
        const { workspaceRows } = snapshot();
        const rows = filterEntries(workspaceRows, parsed.filter).map(({ entry, positions }) => ({
          key: `w:${entry.workspaceId}`,
          title: entry.title,
          positions,
          meta: [{ text: entry.path, className: "dqs-workspace-path" }],
          trailing: api.t("count", { count: entry.count }),
          className: "dqs-workspace-row",
          run() {
            panel.setQuery(remember(entry), {
              selectedKey: scopeStartKey(entry),
            });
          },
          completeTitle() {
            completedQuery = `+${entry.title}`;
            panel.setQuery(completedQuery, { selectedKey: `w:${entry.workspaceId}` });
          },
          // Shift+Enter used to start a session here. Starting a workspace next
          // to this one is the first half of the same intent, and the "=" mode
          // offers the directory listing the old action had no room for.
          shiftRun() {
            const parent = parentWithSeparator(entry.path);
            if (parent === null) {
              panel.setError(api.t("workspacePathFailed"));
              return;
            }
            panel.setQuery(`=${parent}`);
          },
        }));
        return {
          placeholder: api.t("placeholderWorkspaces"),
          listLabel: api.t("listLabelWorkspaces"),
          searchAria: api.t("searchAriaWorkspaces"),
          rows,
          keydown: onListKeydown,
          emptyText: rows.length === 0 ? api.t("emptyWorkspaces") : null,
          note: null,
          hints: [
            { keys: ["Enter"], label: api.t("hintViewSessions") },
            { keys: ["Tab"], label: api.t("hintCompleteTitle") },
            { keys: ["Shift+Enter"], label: api.t("hintWorkspacePath") },
            { keys: ["Esc"], label: api.t("hintClose") },
          ],
          count: api.t("countWorkspaces", { count: rows.length }),
        };
      }

      function scopeView(parsed, panel) {
        const { workspace } = parsed;
        const data = snapshot();
        const sessionRows =
          data.rowFor === null || data.filterSessions === null
            ? []
            : data.filterSessions(workspace.sessions, parsed.filter).map(({ entry, positions }) =>
                data.rowFor(entry, panel, { showWorkspace: false, positions }),
              );
        const rows = [
          {
            key: `c:${workspace.workspaceId}`,
            action: true,
            icon: "+",
            title: api.t("newSession"),
            titleClassName: "dqs-create-label",
            className: "dqs-create-row",
            meta: [],
            run() {
              startSession(panel, workspace.workspaceId);
            },
          },
          ...sessionRows,
        ];
        const note =
          sessionRows.length === 0
            ? workspace.sessions.length === 0
              ? api.t("emptyWorkspaceSessions")
              : api.t("empty")
            : null;
        return {
          placeholder: api.t("placeholderScope"),
          listLabel: api.t("listLabelScope"),
          searchAria: api.t("searchAria"),
          rows,
          emptyText: null,
          note,
          hints: [
            { keys: ["Enter"], label: api.t("hintOpen") },
            { keys: ["Esc"], label: api.t("hintClose") },
          ],
          count: api.t("count", { count: sessionRows.length }),
        };
      }

      return {
        matchers: [
          {
            id: "workspaces",
            priority: 10,
            match(query) {
              if (!query.startsWith("+")) {
                completedQuery = null;
                pendingSeed = null;
                return null;
              }
              // A seeded workspace stays pinned while the query still starts
              // with its token. Typing a filter inside the scope therefore
              // cannot fall back to the first workspace with the same title,
              // which is the condition the list-entry pin already covers.
              if (pendingSeed !== null && !query.startsWith(pendingSeed.token)) {
                pendingSeed = null;
              }
              // A Tab completion stays on the workspace list for this exact
              // query; only the next key (Enter or a space) may open the scope.
              if (completedQuery !== null && query === completedQuery) {
                return { mode: "list", filter: query.slice(1) };
              }
              completedQuery = null;
              const { workspaceRows } = snapshot();
              const seededWorkspace =
                pendingSeed === null
                  ? undefined
                  : workspaceRows.find(
                      (workspace) => workspace.workspaceId === pendingSeed.workspaceId,
                    );
              if (seededWorkspace !== undefined && query.startsWith(pendingSeed.token)) {
                return {
                  mode: "scope",
                  workspace: seededWorkspace,
                  filter: query.slice(pendingSeed.token.length),
                };
              }
              if (pinned !== null && !query.startsWith(pinned.token)) pinned = null;
              const rest = query.slice(1);
              const pinnedWorkspace =
                pinned === null
                  ? undefined
                  : workspaceRows.find((workspace) => workspace.workspaceId === pinned.workspaceId);
              if (pinnedWorkspace && query.startsWith(pinned.token)) {
                return {
                  mode: "scope",
                  workspace: pinnedWorkspace,
                  filter: query.slice(pinned.token.length),
                };
              }
              const matched = matchScopeTitle(rest, workspaceRows);
              if (matched !== null) {
                return {
                  mode: "scope",
                  workspace: matched,
                  filter: rest.slice(matched.title.length + 1),
                };
              }
              return { mode: "list", filter: rest };
            },
            view(state, panel) {
              return state.mode === "list"
                ? listView(state, panel)
                : scopeView(state, panel);
            },
          },
        ],
        dispose: unsubscribe,
      };
    },
  };
});
