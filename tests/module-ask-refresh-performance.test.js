import assert from "node:assert/strict";
import test from "node:test";
import { createSharedStores } from "../src/core/shared-store.js";
import { createAskStore } from "../src/modules/ask/client-store.js";
import { ASK_EVENTS, ASK_RECORDS_PATH } from "../src/modules/ask/shared.js";
import { createAskRecordsView } from "../src/modules/ask-global/logic.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));

function record(id, sessionId, question, status, startedAt, answer = "") {
  return {
    id,
    sessionId,
    question,
    answer,
    reasoning: "",
    status,
    startedAt,
    finishedAt: status === "running" ? null : startedAt + 10,
    history: [],
  };
}

function createHost(initialRecords, clock) {
  const records = new Map(initialRecords.map((item) => [item.id, item]));
  const reads = [];
  let handler = null;
  async function request(path, init = {}) {
    const method = init.method ?? "GET";
    if (method === "GET" && path.startsWith(ASK_RECORDS_PATH)) {
      reads.push(clock());
      const snapshot = [...records.values()].map((item) => ({ ...item }));
      const sessions = {};
      let global = 0;
      for (const item of records.values()) {
        if (item.status !== "running") continue;
        global += 1;
        sessions[item.sessionId] = (sessions[item.sessionId] ?? 0) + 1;
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return { records: snapshot, counts: { global, sessions } };
        },
      };
    }
    return { ok: false, status: 404, async json() { return { error: "not found" }; } };
  }
  return {
    records,
    reads,
    request,
    openEvents(next) {
      handler = next;
      return { close() {} };
    },
    emit(payload) {
      handler?.(payload);
    },
  };
}

test("staying on the global records list while an answer streams does not poll the full list", async () => {
  let clock = 1000;
  const host = createHost(
    [
      record("run", "s1", "deploy?", "running", 100),
      record("done", "s2", "already?", "done", 90, "old"),
    ],
    () => clock,
  );
  const cache = {
    load: () => [],
    save: (items) => ({ ok: true, records: items.slice(), text: "" }),
    clear() {},
  };
  const store = createAskStore({
    request: host.request,
    openEvents: host.openEvents,
    cache,
    now: () => clock,
    translate: (key) => key,
    includeAttachments: () => true,
    selection: () => ({}),
    caps: () => ({ maxConcurrent: 10, maxPerSession: 3 }),
    recordLimit: () => 10 * 1024 * 1024,
    newId: () => "ask-new",
  });
  const bus = createSharedStores();
  const runtimeShared = bus.store("ask-runtime");
  const originsShared = bus.store("ask-records-origins");
  originsShared.publish({
    sessions: {
      byId: { s1: { title: "Session one" }, s2: { title: "Session two" } },
    },
    workspaces: {
      phase: "ready",
      state: "idle",
      archivedSessionIds: [],
      items: [
        {
          workspaceId: "w1",
          title: "Workspace",
          path: "C:/work",
          sessionIds: ["s1", "s2"],
        },
      ],
    },
  });
  runtimeShared.publish({ store, openRecord: () => true });
  const view = createAskRecordsView({
    api: {
      t: (key, params) =>
        params?.count !== undefined ? `${key}:${String(params.count)}` : key,
      services: { uiWorkspace: { openSession() {} } },
    },
    runtimeShared,
    originsShared,
  });
  const panel = { now: 1000, errors: [], setError() {} };

  view({ filter: "" }, panel);
  await tick();
  await tick();
  assert.equal(host.reads.length, 1);
  const initial = view({ filter: "" }, panel);
  assert.deepEqual(initial.rows.map((row) => row.key), ["ag:run", "ag:done"]);

  // More than three refresh-throttle windows pass while the list stays open
  // and the streaming row keeps notifying the shell every 50ms.
  for (let index = 0; index < 80; index += 1) {
    clock += 50;
    host.records.get("run").answer += "x";
    host.emit({ type: ASK_EVENTS.delta, id: "run", text: "x" });
    view({ filter: "" }, panel);
    if (index % 10 === 0) await tick();
  }
  await tick();
  assert.equal(store.find("run").answer.length, 80);
  assert.equal(host.reads.length, 1);

  // A running record created in another session arrives incrementally, is
  // visible immediately, and triggers one freshness refresh once allowed.
  clock += 2000;
  const other = record("other", "s2", "another session?", "running", 200);
  host.records.set("other", other);
  host.emit({ type: ASK_EVENTS.record, record: other });
  const afterNew = view({ filter: "" }, panel);
  await tick();
  await tick();
  assert.equal(host.reads.length, 2);
  assert.ok(afterNew.rows.some((row) => row.key === "ag:other"));
  assert.equal(store.counts().global, 2);

  // A real host status change refreshes stale/ended state.
  clock += 2000;
  const settled = { ...other, status: "done", finishedAt: 8000 };
  host.records.set("other", settled);
  host.emit({ type: ASK_EVENTS.record, record: settled });
  const afterSettle = view({ filter: "" }, panel);
  await tick();
  await tick();
  assert.equal(host.reads.length, 3);
  assert.equal(afterSettle.rows.find((row) => row.key === "ag:other").badge, null);
  assert.equal(store.counts().global, 1);

  // Leaving and entering the same panel refreshes again after throttling.
  view.leave(panel);
  clock += 2000;
  view({ filter: "" }, panel);
  await tick();
  await tick();
  assert.equal(host.reads.length, 4);

  // Reopening the panel is a new view entry as well.
  clock += 2000;
  const reopened = view({ filter: "" }, { ...panel });
  await tick();
  await tick();
  assert.equal(host.reads.length, 5);
  assert.equal(reopened.rows.length, 3);
  store.dispose();
  bus.dispose();
});
