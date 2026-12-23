import assert from "node:assert/strict";
import test from "node:test";
import { createSharedStores } from "../src/core/shared-store.js";
import { ASK_TRIGGERS } from "../src/modules/ask/logic.js";
import {
  ASK_RECORDS_PREFIXES,
  ASK_RECORDS_TRIGGERS,
  createAskRecordsView,
  filterAskRecords,
  projectAskRecords,
} from "../src/modules/ask-global/logic.js";

const ALPHA = "session-aaaa1111";
const BETA = "session-bbbb2222";
const ARCHIVED = "session-cccc3333";
const LOOSE = "session-dddd4444";
const MISSING = "session-eeee5555";
const BLANK = "session-ffff6666";
const SUBAGENT = "session-1111aaaa";
const PARENTED = "session-2222bbbb";
const ARCHIVED_PARENT = "session-3333cccc";
const ARCHIVED_CHILD = "session-4444dddd";
const ARCHIVED_GRANDCHILD = "session-5555eeee";

function record(id, sessionId, question, status, startedAt) {
  return {
    id,
    sessionId,
    question,
    answer: "",
    reasoning: "",
    status,
    startedAt,
    finishedAt: status === "running" ? null : startedAt + 10,
    history: [],
  };
}

function origins() {
  return {
    sessions: {
      byId: {
        [ALPHA]: { displayTitle: "Alpha session" },
        [BETA]: { title: "Beta session" },
        [ARCHIVED]: { title: "Archived session" },
        [LOOSE]: {},
      },
    },
    workspaces: {
      phase: "ready",
      state: "idle",
      error: null,
      pinnedSessionIds: [],
      archivedSessionIds: [ARCHIVED],
      items: [
        {
          workspaceId: "w1",
          title: "Workspace One",
          path: "C:/work/one",
          sessionIds: [ALPHA, ARCHIVED],
        },
        {
          workspaceId: "w2",
          title: "",
          path: "D:/work/two",
          sessionIds: [BETA],
        },
      ],
    },
  };
}

function sampleRecords() {
  return [
    record("run", ALPHA, "deploy?", "running", 9900),
    record("error", ALPHA, "fix?", "error", 9800),
    record("old", BETA, "older?", "done", 9600),
    record("abort", ALPHA, "stop?", "aborted", 9400),
    record("archived", ARCHIVED, "archived?", "done", 9999),
    record("missing", MISSING, "gone?", "running", 9998),
  ];
}

const translate = (key, params) =>
  params !== undefined && params.count !== undefined ? `${key}:${params.count}` : key;

function setupView({
  records = sampleRecords(),
  snapshot = origins(),
  openSession = () => {},
} = {}) {
  const bus = createSharedStores();
  const runtimeShared = bus.store("ask-runtime");
  const originsShared = bus.store("ask-records-origins");
  const state = {
    records,
    opened: [],
    events: [],
    ensured: 0,
    hasRecord: true,
  };
  const store = {
    ensureAll() {
      state.ensured += 1;
    },
    records: () => state.records,
  };
  const runtime = {
    store,
    openRecord(id) {
      state.opened.push(id);
      state.events.push(`record:${id}`);
      return state.hasRecord;
    },
  };
  const api = {
    t: translate,
    services: {
      uiWorkspace: {
        openSession(sessionId) {
          state.events.push(`session:${sessionId}`);
          return openSession(sessionId);
        },
      },
    },
  };
  if (snapshot !== null) originsShared.publish(snapshot);
  runtimeShared.publish(runtime);
  const view = createAskRecordsView({ api, runtimeShared, originsShared });
  function panel(now = 10_000) {
    return {
      now,
      errors: [],
      setError(text) {
        if (text === null) this.errors = [];
        else this.errors.push(text);
      },
    };
  }
  return { view, state, runtimeShared, originsShared, panel };
}

test("the records trigger accepts every ordered pair of compatibility marks", () => {
  assert.deepEqual(ASK_RECORDS_TRIGGERS, ASK_TRIGGERS);
  assert.equal(ASK_RECORDS_PREFIXES.length, 16);
  for (const first of ["?", "？", "﹖", "︖"]) {
    for (const second of ["?", "？", "﹖", "︖"]) {
      assert.ok(ASK_RECORDS_PREFIXES.includes(`${first}${second}`));
    }
  }
});

test("projection keeps available sessions and reads their live origin", () => {
  const entries = projectAskRecords(sampleRecords(), origins());
  assert.deepEqual(
    entries.map((entry) => entry.id),
    ["run", "error", "old", "abort"],
  );
  assert.equal(entries[0].workspaceTitle, "Workspace One");
  assert.equal(entries[0].sessionTitle, "Alpha session");
  assert.equal(entries[0].title, "deploy?");
  assert.equal(entries[2].workspaceTitle, "two");
  assert.equal(entries[2].sessionTitle, "Beta session");
  assert.ok(entries[0].metaLower.includes("workspace one"));
  assert.ok(entries[0].metaLower.includes("c:/work/one"));
  assert.ok(entries[0].metaLower.includes(ALPHA));
});

test("projection falls back to the short id and unknown workspace", () => {
  const entries = projectAskRecords(
    [record("loose", LOOSE, "where?", "done", 20)],
    origins(),
  );
  assert.equal(entries.length, 1);
  assert.equal(entries[0].workspaceTitle, "");
  assert.equal(entries[0].sessionTitle, "dddd4444");
  assert.deepEqual(projectAskRecords(sampleRecords(), null), []);
  assert.deepEqual(projectAskRecords(sampleRecords(), { sessions: null }), []);
});

function pendingWorkspaces() {
  return {
    items: [],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    state: "loading",
    phase: "pending",
    error: null,
  };
}

test("projection hides blank drafts, parented children, and subagents", () => {
  const snapshot = origins();
  Object.assign(snapshot.sessions.byId, {
    [BLANK]: { id: BLANK, title: "Blank draft", blank: true },
    [SUBAGENT]: {
      id: SUBAGENT,
      title: "Subagent",
      parentId: ALPHA,
      origin: "subagent",
    },
    [PARENTED]: { id: PARENTED, title: "Fork child", parentId: ALPHA },
    [ARCHIVED_PARENT]: { id: ARCHIVED_PARENT, title: "Archived parent" },
    [ARCHIVED_CHILD]: {
      id: ARCHIVED_CHILD,
      title: "Child of archived parent",
      parentId: ARCHIVED_PARENT,
      origin: "subagent",
    },
    [ARCHIVED_GRANDCHILD]: {
      id: ARCHIVED_GRANDCHILD,
      title: "Grandchild of archived parent",
      parentId: ARCHIVED_CHILD,
      origin: "subagent",
    },
  });
  snapshot.workspaces.archivedSessionIds.push(ARCHIVED_PARENT);
  const records = [
    record("normal", ALPHA, "normal?", "done", 50),
    record("ordinary", LOOSE, "ordinary?", "done", 40),
    record("blank", BLANK, "draft?", "running", 90),
    record("subagent", SUBAGENT, "sub?", "done", 80),
    record("parented", PARENTED, "child?", "done", 70),
    record("archived-parent", ARCHIVED_PARENT, "parent?", "done", 60),
    record("archived-child", ARCHIVED_CHILD, "hidden child?", "running", 100),
    record("archived-grandchild", ARCHIVED_GRANDCHILD, "hidden grandchild?", "done", 110),
  ];
  const entries = projectAskRecords(records, snapshot);
  assert.deepEqual(
    entries.map((entry) => entry.id),
    ["normal", "ordinary"],
  );
  assert.equal(entries[0].sessionTitle, "Alpha session");
  assert.equal(entries[1].sessionTitle, "dddd4444");
  assert.equal(entries[1].workspaceTitle, "");
});

test("projection fails closed when archive status is missing or not ready", () => {
  const records = sampleRecords();
  const sessions = origins().sessions;
  const ready = origins().workspaces;
  const unconfirmed = [
    { sessions },
    { sessions, workspaces: null },
    { sessions, workspaces: undefined },
    { sessions, workspaces: [] },
    { sessions, workspaces: { items: ready.items } },
    { sessions, workspaces: { items: ready.items, archivedSessionIds: undefined } },
    { sessions, workspaces: { items: ready.items, archivedSessionIds: null } },
    { sessions, workspaces: { items: ready.items, archivedSessionIds: ARCHIVED } },
    { sessions, workspaces: { items: ready.items, archivedSessionIds: new Set([ARCHIVED]) } },
    { sessions, workspaces: pendingWorkspaces() },
    {
      sessions,
      workspaces: { ...ready, items: [], archivedSessionIds: [], phase: "pending", state: "loading" },
    },
    { sessions, workspaces: { ...ready, phase: "pending" } },
    { sessions, workspaces: { ...ready, state: "loading" } },
    { sessions, workspaces: { ...ready, state: "error", error: { code: "offline" } } },
  ];
  for (const snapshot of unconfirmed) {
    assert.deepEqual(projectAskRecords(records, snapshot), []);
  }
  assert.deepEqual(
    projectAskRecords(records, { sessions, workspaces: ready }).map((entry) => entry.id),
    ["run", "error", "old", "abort"],
  );
});

test("records appear once the workspace snapshot is ready and after unarchiving", () => {
  const records = [
    record("live", ALPHA, "live?", "running", 100),
    record("archived", ARCHIVED, "archived?", "done", 200),
  ];
  const snapshot = { sessions: origins().sessions, workspaces: pendingWorkspaces() };
  const { view, originsShared, panel } = setupView({ records, snapshot });
  const pending = view({ filter: "" }, panel());
  assert.deepEqual(pending.rows, []);
  assert.equal(pending.count, "countAskRecords:0");

  const ready = origins();
  originsShared.publish({ sessions: ready.sessions, workspaces: ready.workspaces });
  const available = view({ filter: "" }, panel());
  assert.deepEqual(
    available.rows.map((row) => row.key),
    ["ag:live"],
  );
  assert.equal(available.count, "countAskRecords:1");

  originsShared.publish({
    sessions: ready.sessions,
    workspaces: { ...ready.workspaces, archivedSessionIds: [] },
  });
  const restored = view({ filter: "" }, panel());
  assert.deepEqual(
    restored.rows.map((row) => row.key),
    ["ag:live", "ag:archived"],
  );
  assert.equal(restored.count, "countAskRecords:2");
});

test("a running record stays first even when a settled title scores better", () => {
  const running = {
    id: "run",
    title: "unrelated",
    titleLower: "unrelated",
    metaLower: "deploy notes",
    isRunning: true,
    startedAt: 10,
  };
  const settled = {
    id: "old",
    title: "deploy guide",
    titleLower: "deploy guide",
    metaLower: "unrelated",
    isRunning: false,
    startedAt: 90,
  };
  const result = filterAskRecords([settled, running], "deploy");
  assert.deepEqual(
    result.map(({ entry }) => entry.id),
    ["run", "old"],
  );
  assert.equal(result[1].positions.size, 6);
});

test("filtering searches visible identity fields and excludes answers", () => {
  const records = sampleRecords();
  records[0].answer = "secret-token";
  const entries = projectAskRecords(records, origins());
  assert.deepEqual(
    filterAskRecords(entries, "secret-token").map(({ entry }) => entry.id),
    [],
  );
  assert.deepEqual(
    filterAskRecords(entries, "workspace one").map(({ entry }) => entry.id),
    ["run", "error", "abort"],
  );
  assert.deepEqual(
    filterAskRecords(entries, "bbbb2222").map(({ entry }) => entry.id),
    ["old"],
  );
  assert.deepEqual(
    filterAskRecords(entries, "D:/work/two").map(({ entry }) => entry.id),
    ["old"],
  );
});

test("the records view renders available rows in running and recency order", () => {
  const { view, state, panel } = setupView();
  const result = view({ filter: "" }, panel());
  assert.equal(state.ensured, 1);
  assert.deepEqual(
    result.rows.map((row) => row.key),
    ["ag:run", "ag:error", "ag:old", "ag:abort"],
  );
  assert.deepEqual(
    result.rows.map((row) => row.title),
    ["deploy?", "fix?", "older?", "stop?"],
  );
  assert.deepEqual(
    result.rows[0].meta.map((item) => item.text),
    ["Workspace One", "Alpha session", "time.justNow"],
  );
  assert.deepEqual(
    result.rows[2].meta.map((item) => item.text),
    ["two", "Beta session", "time.justNow"],
  );
  assert.deepEqual(
    result.rows.map((row) => row.badge),
    ["askStatusRunning", "askStatusError", null, "askStatusAborted"],
  );
  assert.equal(result.placeholder, "placeholderAskRecords");
  assert.equal(result.searchAria, "searchAriaAskRecords");
  assert.equal(result.listLabel, "listLabelAskRecords");
  assert.equal(result.count, "countAskRecords:4");
  assert.equal(result.note, "askRecordsRunningNote:1");
  assert.deepEqual(result.hints, [
    { keys: ["Enter"], label: "hintAskRecordsOpen" },
    { keys: ["Esc"], label: "hintClose" },
  ]);
});

test("streaming-only content updates do not request another list refresh", () => {
  const { view, state, panel } = setupView();
  const current = panel();
  view({ filter: "" }, current);
  assert.equal(state.ensured, 1);

  const running = state.records.find((item) => item.id === "run");
  for (let index = 0; index < 20; index += 1) {
    running.answer += "streamed text ";
    running.reasoning += "thought ";
    view({ filter: "" }, current);
    view({ filter: index % 2 === 0 ? "deploy" : "workspace" }, current);
  }
  assert.equal(state.ensured, 1);
});

test("entering, re-entering, and real row changes refresh the list", () => {
  const { view, state, runtimeShared, panel } = setupView();
  const current = panel();
  view({ filter: "" }, current);
  assert.equal(state.ensured, 1);
  view({ filter: "" }, current);
  assert.equal(state.ensured, 1);

  // A new record from another session is a structural change.
  state.records = [
    ...state.records,
    record("other", BETA, "from another session?", "running", 10_000),
  ];
  const added = view({ filter: "" }, current);
  assert.equal(state.ensured, 2);
  assert.ok(added.rows.some((row) => row.key === "ag:other"));

  // A real host status change refreshes; an answer-only change does not.
  state.records = state.records.map((item) =>
    item.id === "other" ? { ...item, status: "done", finishedAt: 10_010 } : item,
  );
  view({ filter: "" }, current);
  assert.equal(state.ensured, 3);
  state.records = state.records.map((item) =>
    item.id === "other" ? { ...item, answer: "settled text" } : item,
  );
  view({ filter: "" }, current);
  assert.equal(state.ensured, 3);

  // Leaving the records mode and entering it again on the same panel refreshes.
  view.leave(current);
  view({ filter: "" }, current);
  assert.equal(state.ensured, 4);

  // Reopening the panel or replacing the published runtime enters a new view.
  view({ filter: "" }, panel());
  assert.equal(state.ensured, 5);
  const replacement = {
    ...runtimeShared.getSnapshot(),
    store: {
      ensureAll() {
        state.ensured += 1;
      },
      records: () => state.records,
    },
  };
  runtimeShared.publish(replacement);
  view({ filter: "" }, current);
  assert.equal(state.ensured, 6);

  runtimeShared.publish(null);
  assert.equal(view({ filter: "" }, current).emptyText, "askRecordsModuleOff");
  assert.equal(state.ensured, 6);
  runtimeShared.publish(replacement);
  view({ filter: "" }, current);
  assert.equal(state.ensured, 7);
});

test("a filter keeps group order, drops the global note, and explains a miss", () => {
  const { view, panel } = setupView();
  const matched = view({ filter: "workspace one" }, panel());
  assert.deepEqual(
    matched.rows.map((row) => row.key),
    ["ag:run", "ag:error", "ag:abort"],
  );
  assert.ok(matched.rows.every((row) => row.positions.size === 0));
  assert.equal(matched.note, null);
  assert.equal(matched.count, "countAskRecords:3");

  const titleHit = view({ filter: "deploy" }, panel());
  assert.deepEqual(titleHit.rows.map((row) => row.key), ["ag:run"]);
  assert.equal(titleHit.rows[0].positions.size, 6);

  const miss = view({ filter: "nothing-matches" }, panel());
  assert.deepEqual(miss.rows, []);
  assert.equal(miss.emptyText, "emptyAskRecordsFiltered");
  assert.equal(miss.note, null);
  assert.deepEqual(miss.hints, [{ keys: ["Esc"], label: "hintClose" }]);
  assert.equal(miss.count, "countAskRecords:0");
});

test("an empty store, an unknown workspace, and the closed ask module read distinctly", () => {
  const empty = setupView({ records: [] });
  const emptyView = empty.view({ filter: "" }, empty.panel());
  assert.equal(emptyView.emptyText, "emptyAskRecords");
  assert.equal(emptyView.note, null);

  const looseRecords = [record("loose", LOOSE, "where?", "done", 20)];
  const loose = setupView({ records: looseRecords });
  const looseView = loose.view({ filter: "" }, loose.panel(30_000));
  assert.equal(looseView.rows[0].meta[0].text, "askRecordsUnknownWorkspace");
  assert.equal(looseView.rows[0].meta[1].text, "dddd4444");

  const closed = setupView();
  closed.runtimeShared.publish(null);
  const off = closed.view({ filter: "" }, closed.panel());
  assert.deepEqual(off.rows, []);
  assert.equal(off.emptyText, "askRecordsModuleOff");
  assert.equal(off.count, "countAskRecords:0");
});

test("opening a row switches the session before asking the ask view for its detail", () => {
  const { view, state, panel } = setupView();
  const current = panel();
  const result = view({ filter: "" }, current);
  result.rows[0].run();
  assert.deepEqual(state.events, [`session:${ALPHA}`, "record:run"]);
  assert.deepEqual(current.errors, []);
});

test("open failures keep the records list and report the matching error", () => {
  const thrown = setupView({
    openSession() {
      throw new Error("cannot open");
    },
  });
  const thrownPanel = thrown.panel();
  thrown.view({ filter: "" }, thrownPanel).rows[0].run();
  assert.deepEqual(thrown.state.opened, []);
  assert.deepEqual(thrownPanel.errors, ["openFailed"]);

  const gone = setupView();
  gone.state.hasRecord = false;
  const gonePanel = gone.panel();
  gone.view({ filter: "" }, gonePanel).rows[0].run();
  assert.deepEqual(gone.state.opened, ["run"]);
  assert.deepEqual(gonePanel.errors, ["askRecordsOpenFailed"]);
});

test("a thenable open waits for the session before handing over the detail", async () => {
  let resolveOpen;
  let rejectOpen;
  const pending = new Promise((resolve, reject) => {
    resolveOpen = resolve;
    rejectOpen = reject;
  });
  const { view, state, panel } = setupView({ openSession: () => pending });
  const current = panel();
  view({ filter: "" }, current).rows[0].run();
  assert.deepEqual(state.events, [`session:${ALPHA}`]);
  resolveOpen();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(state.events, [`session:${ALPHA}`, "record:run"]);
  assert.deepEqual(current.errors, []);

  let failOpen;
  const failing = new Promise((_resolve, reject) => {
    failOpen = reject;
  });
  const second = setupView({ openSession: () => failing });
  const secondPanel = second.panel();
  second.view({ filter: "" }, secondPanel).rows[0].run();
  failOpen(new Error("session is gone"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(second.state.opened, []);
  assert.deepEqual(secondPanel.errors, ["openFailed"]);
});
