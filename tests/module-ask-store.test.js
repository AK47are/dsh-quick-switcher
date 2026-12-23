import assert from "node:assert/strict";
import test from "node:test";
import { createAskStore, openAskEvents } from "../src/modules/ask/client-store.js";
import {
  ASK_APPEND_PATH,
  ASK_CLEAR_PATH,
  ASK_EVENTS,
  ASK_PATH,
  ASK_RECORDS_PATH,
  ASK_REGENERATE_PATH,
  ASK_RESET_PATH,
  ASK_STOP_PATH,
  ASK_USAGE_PATH,
  FORK_PATH,
} from "../src/modules/ask/shared.js";
import { weighAskRecords } from "../src/modules/ask/storage.js";

/** A Fetch `Response` double with the two fields the store reads. */
function response(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return payload;
    },
  };
}

/** One record with the host shape; overrides are applied last. */
function record(id, overrides = {}) {
  return {
    id,
    sessionId: "s1",
    question: "why?",
    answer: "",
    reasoning: "",
    includeAttachments: true,
    choice: { provider: "", model: "", effort: "lowest" },
    provider: "",
    model: "",
    effort: "",
    effortName: "",
    usage: null,
    status: "running",
    error: null,
    atSeq: 0,
    startedAt: 1,
    finishedAt: null,
    ...overrides,
  };
}

function fakeCache(initial = []) {
  const state = { records: initial.slice(), saves: 0, clears: 0 };
  return {
    state,
    load: () => state.records.slice(),
    save(records) {
      state.saves += 1;
      state.records = records.slice();
      return { ok: true, records: state.records, text: "" };
    },
    clear() {
      state.clears += 1;
      state.records = [];
    },
  };
}

/**
 * A host double: the POST routes answer JSON, the records route answers the
 * current map, and the event channel is captured so a test can push frames.
 */
function fakeHost() {
  const state = {
    records: new Map(),
    calls: [],
    askStatus: 200,
    askError: "refused",
    appendStatus: 200,
    appendError: "append refused",
    askGate: null,
    listGates: [],
    emit: null,
    closed: false,
  };

  async function request(path, init = {}) {
    const method = init.method ?? "GET";
    state.calls.push({ path, method, body: init.body });
    if (method === "POST") {
      const body = init.body === undefined ? {} : JSON.parse(init.body);
      if (path === ASK_PATH) {
        if (state.askStatus !== 200) return response(state.askStatus, { error: state.askError });
        const created = record(body.recordId, {
          sessionId: body.sessionId,
          question: body.question,
          includeAttachments: body.includeAttachments,
          choice: {
            provider: body.provider ?? "",
            model: body.model ?? "",
            effort: body.reasoningEffort,
          },
          answer: "",
          status: "running",
          atSeq: 4,
        });
        state.records.set(created.id, created);
        if (state.askGate !== null) {
          const gate = state.askGate;
          state.askGate = null;
          await gate;
        }
        return response(200, { record: created });
      }
      if (path === ASK_STOP_PATH) {
        const current = state.records.get(body.id);
        const stopped = { ...current, status: "aborted", finishedAt: 2000 };
        state.records.set(stopped.id, stopped);
        return response(200, { record: stopped });
      }
      if (path === ASK_APPEND_PATH) {
        if (state.appendStatus !== 200) {
          return response(state.appendStatus, { error: state.appendError });
        }
        const current = state.records.get(body.recordId);
        if (current === undefined) return response(404, { error: "missing" });
        const settled = {
          question: current.question,
          answer: current.answer,
          reasoning: current.reasoning,
          provider: current.provider,
          model: current.model,
          effort: current.effort,
          effortName: current.effortName,
          usage: current.usage,
          status: current.status === "running" ? "aborted" : current.status,
          error: current.error,
          atSeq: current.atSeq,
          startedAt: current.startedAt,
          finishedAt: current.finishedAt,
        };
        const next = {
          ...current,
          question: body.question,
          answer: "",
          reasoning: "",
          usage: null,
          status: "running",
          error: null,
          atSeq: null,
          startedAt: 3000,
          finishedAt: null,
          history: [...(current.history ?? []), settled],
        };
        state.records.set(next.id, next);
        return response(200, { record: next });
      }
      if (path === ASK_REGENERATE_PATH) {
        const current = state.records.get(body.id);
        const regenerated = {
          ...current,
          answer: "",
          reasoning: "",
          usage: null,
          error: null,
          status: "running",
          finishedAt: null,
        };
        state.records.set(regenerated.id, regenerated);
        return response(200, { record: regenerated });
      }
      if (path === ASK_RESET_PATH) {
        const current = state.records.get(body.id);
        const first =
          Array.isArray(current.history) && current.history[0]?.question
            ? current.history[0].question
            : current.question;
        const reset = {
          ...current,
          question: first,
          answer: "",
          reasoning: "",
          usage: null,
          error: null,
          status: "running",
          finishedAt: null,
          history: [],
        };
        state.records.set(reset.id, reset);
        return response(200, { record: reset });
      }
      if (path === ASK_CLEAR_PATH) {
        state.records.clear();
        return response(200, { ok: true });
      }
      if (path === ASK_USAGE_PATH) {
        return response(200, { bytes: 12, count: state.records.size });
      }
      if (path === FORK_PATH) {
        return response(200, { sessionId: "child" });
      }
      return response(404, { error: "unknown route" });
    }
    if (path.startsWith(ASK_RECORDS_PATH)) {
      const sessionId = new URL(path, "http://127.0.0.1").searchParams.get("sessionId");
      // Capture the snapshot when the request arrives, before any gate opens,
      // so a test can hold an old list while the host and client move on.
      const records = [...state.records.values()]
        .filter((item) => sessionId === null || item.sessionId === sessionId)
        .map((item) => ({ ...item }));
      let global = 0;
      const sessions = {};
      for (const item of state.records.values()) {
        if (item.status !== "running") continue;
        global += 1;
        sessions[item.sessionId] = (sessions[item.sessionId] ?? 0) + 1;
      }
      const gate = state.listGates.shift() ?? null;
      if (gate !== null) await gate;
      return response(200, { records, counts: { global, sessions } });
    }
    return response(404, { error: "unknown route" });
  }

  function openEvents(handler) {
    state.emit = handler;
    return {
      close() {
        state.closed = true;
      },
    };
  }

  return { state, request, openEvents };
}

function makeStore(host, options = {}) {
  const cache = options.cache ?? fakeCache();
  const store = createAskStore({
    request: host.request,
    openEvents: host.openEvents,
    cache,
    now: options.now ?? (() => 1000),
    translate: (key) => key,
    includeAttachments: () => true,
    selection: () => ({ provider: "", model: "", effort: "lowest" }),
    caps: () => options.caps ?? { maxConcurrent: 10, maxPerSession: 3 },
    recordLimit: () => options.recordLimit ?? 1024 * 1024,
    newId: options.newId ?? (() => "ask-new"),
    onActivity: options.onActivity,
  });
  return { store, cache };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Hold the next records GET after it captured its snapshot. */
function holdNextList(host) {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  host.state.listGates.push(gate);
  return release;
}

test("asking posts the host request and shows the row before the answer arrives", async () => {
  const host = fakeHost();
  const { store, cache } = makeStore(host);
  const created = store.ask("s1", " why? ", "card");
  assert.equal(created.id, "ask-new");
  assert.equal(created.status, "running");
  assert.equal(store.entriesOf("s1").length, 1);
  assert.equal(cache.state.records.length, 1);

  await tick();
  const call = host.state.calls.find((item) => item.path === ASK_PATH);
  assert.ok(call !== undefined);
  const body = JSON.parse(call.body);
  assert.equal(body.recordId, "ask-new");
  assert.equal(body.sessionId, "s1");
  assert.equal(body.question, "why?");
  assert.equal(body.context, "card");
  assert.equal(body.maxConcurrent, 10);
  assert.equal(body.maxPerSession, 3);
  assert.equal(host.state.records.get("ask-new").status, "running");
  store.dispose();
});

test("the host snapshot and deltas update the cached record", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  const created = store.ask("s1", "why?");
  await tick();

  host.state.emit({ type: ASK_EVENTS.delta, id: created.id, text: "because" });
  host.state.emit({ type: ASK_EVENTS.reasoning, id: created.id, text: "thinking" });
  assert.equal(store.find(created.id).answer, "because");
  assert.equal(store.find(created.id).reasoning, "thinking");

  host.state.emit({
    type: ASK_EVENTS.record,
    record: { ...store.find(created.id), status: "done", finishedAt: 2000 },
  });
  assert.equal(store.find(created.id).status, "done");
  store.dispose();
});

test("a reconnect settles cached running rows the host no longer owns", () => {
  const host = fakeHost();
  const cache = fakeCache([record("ask-old", { status: "running" })]);
  const { store } = makeStore(host, { cache });
  host.state.emit({
    type: ASK_EVENTS.hello,
    runningIds: [],
    counts: { global: 0, sessions: {} },
  });
  assert.equal(store.find("ask-old").status, "aborted");
  assert.ok(Number.isFinite(store.find("ask-old").finishedAt));
  store.dispose();
});

test("the concurrency caps disable asking", () => {
  const host = fakeHost();
  const { store } = makeStore(host, { caps: { maxConcurrent: 1, maxPerSession: 3 } });
  assert.equal(store.canAsk("s1"), true);
  store.ask("s1", "one");
  assert.equal(store.canAsk("s1"), false);
  assert.equal(store.ask("s1", "two"), null);
  store.dispose();
});

test("the per-session cap is independent from the global one", () => {
  const host = fakeHost();
  const { store } = makeStore(host, { caps: { maxConcurrent: 10, maxPerSession: 1 } });
  store.ask("s1", "one");
  assert.equal(store.canAsk("s1"), false);
  assert.equal(store.canAsk("s2"), true);
  store.dispose();
});

test("stopping posts the record id and keeps the aborted answer", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  const created = store.ask("s1", "why?");
  await tick();
  host.state.records.set(created.id, { ...created, answer: "part", status: "running" });
  const ok = await store.stop("s1", created.id);
  assert.equal(ok, true);
  assert.equal(store.find(created.id).status, "aborted");
  const call = host.state.calls.find((item) => item.path === ASK_STOP_PATH);
  assert.deepEqual(JSON.parse(call.body), { id: created.id });
  store.dispose();
});

test("regenerating clears the record through the host", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  const created = store.ask("s1", "why?");
  await tick();
  host.state.records.set(created.id, {
    ...created,
    answer: "old",
    reasoning: "old thought",
    status: "done",
    finishedAt: 500,
  });
  host.state.emit({ type: ASK_EVENTS.record, record: host.state.records.get(created.id) });
  await store.regenerate("s1", created.id, "");
  const reset = store.find(created.id);
  assert.equal(reset.status, "running");
  assert.equal(reset.answer, "");
  assert.equal(reset.reasoning, "");
  assert.equal(reset.finishedAt, null);
  store.dispose();
});

test("appending moves the settled turn into history and asks again", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  const created = store.ask("s1", "why?");
  await tick();
  host.state.records.set(created.id, {
    ...created,
    answer: "first answer",
    status: "done",
    finishedAt: 500,
    history: [],
  });
  host.state.emit({ type: ASK_EVENTS.record, record: host.state.records.get(created.id) });

  const next = store.append("s1", created.id, "and then?");
  assert.equal(next.status, "running");
  assert.equal(next.question, "and then?");
  assert.equal(next.history.length, 1);
  assert.equal(next.history[0].question, "why?");
  assert.equal(next.history[0].answer, "first answer");
  assert.equal(store.entriesOf("s1").length, 1);
  assert.equal(store.counts().global, 1);

  await tick();
  const call = host.state.calls.find((item) => item.path === ASK_APPEND_PATH);
  assert.ok(call !== undefined);
  const body = JSON.parse(call.body);
  assert.equal(body.recordId, created.id);
  assert.equal(body.sessionId, "s1");
  assert.equal(body.question, "and then?");
  assert.equal(store.find(created.id).status, "running");
  store.dispose();
});

test("a refused append keeps the history and marks the new turn", async () => {
  const host = fakeHost();
  host.state.appendStatus = 409;
  host.state.appendError = "the side-question concurrency limit was reached";
  const { store } = makeStore(host);
  const created = store.ask("s1", "why?");
  await tick();
  host.state.records.set(created.id, {
    ...created,
    answer: "first",
    status: "done",
    finishedAt: 500,
    history: [],
  });
  host.state.emit({ type: ASK_EVENTS.record, record: host.state.records.get(created.id) });

  const next = store.append("s1", created.id, "more?");
  assert.equal(next.status, "running");
  await tick();
  const failed = store.find(created.id);
  assert.equal(failed.status, "error");
  assert.match(failed.error, /concurrency limit/u);
  assert.equal(failed.history.length, 1);
  assert.equal(failed.history[0].answer, "first");
  store.dispose();
});

test("appending is refused at the per-session cap", () => {
  const host = fakeHost();
  const cache = fakeCache([
    record("ask-done", { status: "done", answer: "a", sessionId: "s1" }),
    record("ask-run", { status: "running", sessionId: "s1" }),
  ]);
  const { store } = makeStore(host, { cache, caps: { maxPerSession: 1 } });
  assert.equal(store.append("s1", "ask-done", "more?"), null);
  assert.equal(
    host.state.calls.some((item) => item.path === ASK_APPEND_PATH),
    false,
  );
  store.dispose();
});

test("resetting a thread drops the local history", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  const created = store.ask("s1", "why?");
  await tick();
  host.state.records.set(created.id, {
    ...created,
    question: "latest?",
    answer: "a",
    status: "done",
    finishedAt: 500,
    history: [{ question: "why?", answer: "first", status: "done", startedAt: 1 }],
  });
  host.state.emit({ type: ASK_EVENTS.record, record: host.state.records.get(created.id) });

  await store.reset("s1", created.id, "");
  const reset = store.find(created.id);
  assert.equal(reset.status, "running");
  assert.equal(reset.question, "why?");
  assert.equal(reset.history.length, 0);
  store.dispose();
});

test("regenerating a thread keeps its history and current question", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  const created = store.ask("s1", "why?");
  await tick();
  host.state.records.set(created.id, {
    ...created,
    question: "latest?",
    answer: "a",
    status: "done",
    finishedAt: 500,
    history: [{ question: "why?", answer: "first", status: "done", startedAt: 1 }],
  });
  host.state.emit({ type: ASK_EVENTS.record, record: host.state.records.get(created.id) });

  await store.regenerate("s1", created.id, "");
  const regenerated = store.find(created.id);
  assert.equal(regenerated.status, "running");
  assert.equal(regenerated.question, "latest?");
  assert.equal(regenerated.history.length, 1);
  assert.equal(regenerated.history[0].answer, "first");
  store.dispose();
});

test("fork names the record and returns the child session", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  const created = store.ask("s1", "why?");
  await tick();
  const child = await store.fork("s1", created.id);
  assert.equal(child, "child");
  const call = host.state.calls.find((item) => item.path === FORK_PATH);
  assert.deepEqual(JSON.parse(call.body), { sessionId: "s1", recordId: created.id });
  store.dispose();
});

test("refreshing merges the host list and drops records it no longer has", async () => {
  const host = fakeHost();
  const cache = fakeCache([record("gone", { status: "done", sessionId: "s1" })]);
  const { store } = makeStore(host, { cache });
  host.state.records.set("kept", record("kept", { sessionId: "s1", status: "done" }));
  await store.refresh("s1");
  assert.equal(store.find("gone"), null);
  assert.equal(store.find("kept").status, "done");
  store.dispose();
});

test("a refreshed running row the host does not list is marked stopped", async () => {
  const host = fakeHost();
  const cache = fakeCache([record("ghost", { status: "running", sessionId: "s1" })]);
  const { store } = makeStore(host, { cache });
  await store.refresh("s1");
  assert.equal(store.find("ghost").status, "aborted");
  store.dispose();
});

test("refreshing keeps a live running answer instead of the slower host write", async () => {
  const host = fakeHost();
  const cache = fakeCache([
    record("live", { status: "running", sessionId: "s1", answer: "fresh" }),
  ]);
  const { store } = makeStore(host, { cache });
  host.state.records.set(
    "live",
    record("live", { status: "running", sessionId: "s1", answer: "stale" }),
  );
  await store.refresh("s1");
  assert.equal(store.find("live").answer, "fresh");
  store.dispose();
});

test("refreshAll merges every session and drops settled records the host no longer has", async () => {
  const host = fakeHost();
  const cache = fakeCache([
    record("old-done", { status: "done", sessionId: "s1" }),
    record("old-aborted", { status: "aborted", sessionId: "s2" }),
    record("ghost", { status: "running", sessionId: "s3" }),
    record("live-s1", { status: "running", sessionId: "s1", answer: "live" }),
  ]);
  const { store } = makeStore(host, { cache });
  host.state.records.set(
    "live-s1",
    record("live-s1", { status: "running", sessionId: "s1", answer: "fresh" }),
  );
  host.state.records.set(
    "live-s2",
    record("live-s2", { status: "running", sessionId: "s2", answer: "stale" }),
  );

  await store.refreshAll();
  assert.equal(store.find("old-done"), null);
  assert.equal(store.find("old-aborted"), null);
  assert.equal(store.find("ghost").status, "aborted");
  assert.equal(store.find("live-s1").answer, "live");
  assert.equal(store.find("live-s2").answer, "stale");
  const listCall = host.state.calls.find((item) => item.path === ASK_RECORDS_PATH);
  assert.ok(listCall !== undefined);
  assert.equal(listCall.method, "GET");
  store.dispose();
});

test("a stale full refresh cannot roll back a record settled by the event channel", async () => {
  const host = fakeHost();
  const cache = fakeCache([
    record("ask-1", { status: "running", answer: "old", startedAt: 10 }),
  ]);
  const { store } = makeStore(host, { cache });
  host.state.records.set(
    "ask-1",
    record("ask-1", { status: "running", answer: "old", startedAt: 10 }),
  );

  const release = holdNextList(host);
  const refreshed = store.refreshAll();
  await tick();
  // The event channel settles and replaces the answer while the list GET is
  // still carrying the previous running snapshot.
  const settled = record("ask-1", {
    status: "done",
    answer: "new final answer",
    startedAt: 10,
    finishedAt: 2000,
  });
  host.state.records.set("ask-1", settled);
  host.state.emit({ type: ASK_EVENTS.record, record: settled });
  assert.equal(store.find("ask-1").status, "done");
  assert.equal(store.find("ask-1").answer, "new final answer");
  assert.deepEqual(store.counts(), { global: 0, sessions: {} });

  release();
  await refreshed;
  const row = store.find("ask-1");
  assert.equal(row.status, "done");
  assert.equal(row.answer, "new final answer");
  assert.equal(row.finishedAt, 2000);
  assert.deepEqual(store.counts(), { global: 0, sessions: {} });
  assert.equal(cache.state.records[0].status, "done");
  assert.equal(cache.state.records[0].answer, "new final answer");
  store.dispose();
});

test("a stale session refresh cannot roll back newer streamed state either", async () => {
  const host = fakeHost();
  const cache = fakeCache([
    record("ask-1", { status: "running", answer: "old", startedAt: 10 }),
  ]);
  const { store } = makeStore(host, { cache });
  host.state.records.set(
    "ask-1",
    record("ask-1", { status: "running", answer: "old", startedAt: 10 }),
  );

  const release = holdNextList(host);
  const refreshed = store.refresh("s1");
  await tick();
  const settled = record("ask-1", {
    status: "done",
    answer: "new final answer",
    startedAt: 10,
    finishedAt: 2000,
  });
  host.state.records.set("ask-1", settled);
  host.state.emit({ type: ASK_EVENTS.record, record: settled });

  release();
  await refreshed;
  assert.equal(store.find("ask-1").status, "done");
  assert.equal(store.find("ask-1").answer, "new final answer");
  assert.deepEqual(store.counts(), { global: 0, sessions: {} });
  store.dispose();
});

test("a stale empty refresh cannot abort a record created before it returns", async () => {
  const host = fakeHost();
  const { store, cache } = makeStore(host);
  const release = holdNextList(host);
  const refreshed = store.refreshAll();
  await tick();

  const created = store.ask("s1", "fresh question");
  await tick();
  await tick();
  // The POST has settled and released its pending guard before the old list
  // arrives; the list snapshot predates the new record entirely.
  assert.ok(host.state.records.has(created.id));
  release();
  await refreshed;

  const row = store.find(created.id);
  assert.equal(row?.status, "running");
  assert.equal(row.sessionId, "s1");
  assert.deepEqual(store.counts(), { global: 1, sessions: { s1: 1 } });
  host.state.emit({ type: ASK_EVENTS.delta, id: created.id, text: "streamed anyway" });
  assert.equal(store.find(created.id).answer, "streamed anyway");
  assert.equal(cache.state.records.some((item) => item.id === created.id), true);
  store.dispose();
});

test("a stale refresh cannot restore the previous turn over a completed regenerate", async () => {
  const host = fakeHost();
  const previous = record("ask-1", {
    status: "done",
    answer: "previous answer",
    startedAt: 10,
    finishedAt: 20,
  });
  const cache = fakeCache([previous]);
  const { store } = makeStore(host, { cache });
  host.state.records.set("ask-1", previous);

  const release = holdNextList(host);
  const refreshed = store.refreshAll();
  await tick();
  assert.equal(await store.regenerate("s1", "ask-1", ""), true);
  assert.equal(store.find("ask-1").status, "running");
  assert.equal(store.find("ask-1").answer, "");
  assert.deepEqual(store.counts(), { global: 1, sessions: { s1: 1 } });

  release();
  await refreshed;
  assert.equal(store.find("ask-1").status, "running");
  assert.equal(store.find("ask-1").answer, "");
  assert.deepEqual(store.counts(), { global: 1, sessions: { s1: 1 } });
  host.state.emit({ type: ASK_EVENTS.delta, id: "ask-1", text: "fresh attempt" });
  assert.equal(store.find("ask-1").answer, "fresh attempt");
  store.dispose();
});

test("a clear during a refresh is not undone by the older list snapshot", async () => {
  const host = fakeHost();
  const old = record("ask-1", { status: "done", answer: "old", startedAt: 10 });
  const cache = fakeCache([old]);
  const { store } = makeStore(host, { cache });
  host.state.records.set("ask-1", old);

  const release = holdNextList(host);
  const refreshed = store.refreshAll();
  await tick();
  await store.clearRecords();
  assert.deepEqual(store.records(), []);
  release();
  await refreshed;
  assert.deepEqual(store.records(), []);
  assert.deepEqual(cache.state.records, []);
  assert.deepEqual(store.counts(), { global: 0, sessions: {} });
  store.dispose();
});

test("events before and after a refresh stay in order with the list snapshot", async () => {
  const host = fakeHost();
  const cache = fakeCache([
    record("first", { status: "running", answer: "old", startedAt: 10 }),
  ]);
  const { store } = makeStore(host, { cache });
  // An event that settled before the request was made is already part of the
  // snapshot; the refresh keeps the settled state and its zero running count.
  const settledBefore = record("first", {
    status: "done",
    answer: "settled before request",
    startedAt: 10,
    finishedAt: 100,
  });
  host.state.records.set("first", settledBefore);
  host.state.emit({ type: ASK_EVENTS.record, record: settledBefore });
  await store.refreshAll();
  assert.equal(store.find("first").status, "done");
  assert.equal(store.find("first").answer, "settled before request");
  assert.deepEqual(store.counts(), { global: 0, sessions: {} });

  // An event after the response still lands on top of the refreshed row.
  const running = record("second", { status: "running", startedAt: 20 });
  host.state.records.set("second", running);
  await store.refreshAll();
  assert.equal(store.find("second").status, "running");
  host.state.emit({ type: ASK_EVENTS.delta, id: "second", text: "late chunk" });
  host.state.emit({
    type: ASK_EVENTS.record,
    record: { ...store.find("second"), status: "done", finishedAt: 200 },
  });
  assert.equal(store.find("second").status, "done");
  assert.equal(store.find("second").answer, "late chunk");
  assert.deepEqual(store.counts(), { global: 0, sessions: {} });
  store.dispose();
});

test("refresh still reconciles host deletions, orphans, and live text after a race", async () => {
  const host = fakeHost();
  const cache = fakeCache([
    record("live", { status: "running", answer: "local stream", startedAt: 30 }),
    record("deleted", { status: "done", answer: "host removed me", startedAt: 20 }),
    record("ghost", { status: "running", answer: "not on host", startedAt: 10 }),
  ]);
  const { store } = makeStore(host, { cache });
  host.state.records.set(
    "live",
    record("live", { status: "running", answer: "stale host copy", startedAt: 30 }),
  );

  // A refresh whose snapshot still carries an older running copy must keep the
  // live local text while it settles unrelated records normally.
  const release = holdNextList(host);
  const stale = store.refreshAll();
  await tick();
  host.state.records.set(
    "live",
    record("live", { status: "running", answer: "still stale on host", startedAt: 30 }),
  );
  release();
  await stale;
  assert.equal(store.find("live").answer, "local stream");
  assert.equal(store.find("deleted"), null);
  assert.equal(store.find("ghost").status, "aborted");
  assert.deepEqual(store.counts(), { global: 1, sessions: { s1: 1 } });

  // A later refresh must still apply the authoritative host view.
  host.state.records.set(
    "live",
    record("live", {
      status: "done",
      answer: "host final",
      startedAt: 30,
      finishedAt: 3000,
    }),
  );
  await store.refreshAll();
  assert.equal(store.find("live").status, "done");
  assert.equal(store.find("live").answer, "host final");
  assert.deepEqual(store.counts(), { global: 0, sessions: {} });
  store.dispose();
});

test("concurrent session and full refreshes keep the newest snapshot without dropping rows", async () => {
  for (const releaseNewestFirst of [true, false]) {
    const host = fakeHost();
    const cache = fakeCache([
      record("shared", { status: "done", answer: "v1", startedAt: 10 }),
      record("other", { status: "done", answer: "keep", sessionId: "s2", startedAt: 5 }),
    ]);
    const { store } = makeStore(host, { cache });
    host.state.records.set(
      "shared",
      record("shared", { status: "done", answer: "v1", startedAt: 10 }),
    );
    host.state.records.set(
      "other",
      record("other", { status: "done", answer: "keep", sessionId: "s2", startedAt: 5 }),
    );

    const releaseAll = holdNextList(host);
    const allTask = store.refreshAll();
    await tick();
    // The host moves on after the full list was captured: an updated row in
    // s1 and a new s1 row the old full snapshot does not contain.
    host.state.records.set(
      "shared",
      record("shared", { status: "done", answer: "v2", startedAt: 10 }),
    );
    host.state.records.set(
      "fresh",
      record("fresh", { status: "done", answer: "new", startedAt: 20 }),
    );
    const releaseSession = holdNextList(host);
    const sessionTask = store.refresh("s1");
    await tick();

    const finish = async (release, task) => {
      release();
      await task;
    };
    if (releaseNewestFirst) {
      await finish(releaseSession, sessionTask);
      assert.equal(store.find("shared").answer, "v2");
      assert.equal(store.find("fresh").answer, "new");
      await finish(releaseAll, allTask);
    } else {
      await finish(releaseAll, allTask);
      await finish(releaseSession, sessionTask);
    }

    assert.equal(store.find("shared").answer, "v2");
    assert.equal(store.find("fresh").answer, "new");
    assert.equal(store.find("other").answer, "keep");
    assert.equal(store.records().length, 3);
    assert.deepEqual(store.counts(), { global: 0, sessions: {} });
    store.dispose();
  }
});

test("cache trimming keeps host records visible in the shared store", async () => {
  const host = fakeHost();
  const answer = "a".repeat(200_000);
  const hostRecords = [1, 2, 3, 4].map((order) =>
    record(`ask-${order}`, {
      status: "done",
      answer,
      startedAt: order,
      finishedAt: order + 10,
    }),
  );
  const hostBytes = hostRecords.reduce(
    (total, item) => total + Buffer.byteLength(JSON.stringify(item), "utf8"),
    0,
  );
  const limit = 1024 * 1024;
  assert.ok(hostBytes < limit, String(hostBytes));
  assert.ok(weighAskRecords(hostRecords).bytes > limit);
  for (const item of hostRecords) host.state.records.set(item.id, item);

  const { store, cache } = makeStore(host, { recordLimit: limit });
  await store.refreshAll();

  assert.deepEqual(
    store.records().map((item) => item.id),
    ["ask-4", "ask-3", "ask-2", "ask-1"],
  );
  assert.equal(cache.state.records.length, 2);
  assert.deepEqual(
    cache.state.records.map((item) => item.id),
    ["ask-4", "ask-3"],
  );
  assert.ok(weighAskRecords(cache.state.records).bytes <= limit);
  // The bounded browser cache must not narrow later refreshes either.
  await store.refreshAll();
  assert.equal(store.records().length, 4);
  assert.ok(weighAskRecords(cache.state.records).bytes <= limit);
  store.dispose();
});

test("a large refresh merges the whole list with one notification and consistent counts", async () => {
  const host = fakeHost();
  const previous = record("ask-running", {
    status: "running",
    answer: "old",
    startedAt: 900,
  });
  const cache = fakeCache([previous]);
  host.state.records.set(
    "ask-running",
    record("ask-running", {
      status: "done",
      answer: "final",
      startedAt: 900,
      finishedAt: 1500,
    }),
  );
  const total = 502;
  for (let index = 1; index <= total; index += 1) {
    const id = `ask-${String(index).padStart(3, "0")}`;
    const status = index % 10 === 0 ? "running" : "done";
    host.state.records.set(
      id,
      record(id, {
        sessionId: `s${(index % 3) + 1}`,
        status,
        answer: `answer ${index}`,
        startedAt: 1000 + index,
        finishedAt: status === "running" ? null : 2000 + index,
      }),
    );
  }
  const activities = [];
  const { store } = makeStore(host, { cache, onActivity: (value) => activities.push(value) });
  let notifications = 0;
  const unsubscribe = store.subscribe(() => {
    notifications += 1;
  });

  await store.refreshAll();
  unsubscribe();
  assert.equal(notifications, 1);
  assert.equal(activities.length, 1);
  assert.equal(activities[0].settled.id, "ask-running");
  assert.equal(activities[0].settled.status, "done");
  assert.equal(store.records().length, total + 1);
  assert.equal(store.find("ask-running").status, "done");
  assert.equal(store.find("ask-running").answer, "final");
  assert.equal(store.counts().global, Math.floor(total / 10));
  assert.equal(store.runningCount("s2"), 17);
  assert.equal(store.runningCount("s3"), 17);
  assert.equal(store.runningCount("s1"), 16);
  assert.equal(cache.state.records.length, total + 1);
  assert.equal(cache.state.records.find((item) => item.id === "ask-running").status, "done");
  store.dispose();
});

test("a refresh replaces only changed rows and skips rewriting an unchanged cache", async () => {
  const host = fakeHost();
  const total = 120;
  for (let index = 1; index <= total; index += 1) {
    const id = `ask-${String(index).padStart(3, "0")}`;
    host.state.records.set(
      id,
      record(id, {
        status: "done",
        answer: `answer ${index}`,
        startedAt: 1000 + index,
        finishedAt: 2000 + index,
      }),
    );
  }
  const { store, cache } = makeStore(host, { recordLimit: 10 * 1024 * 1024 });
  await store.refreshAll();
  const before = new Map(store.records().map((item) => [item.id, item]));
  let notifications = 0;
  const unsubscribe = store.subscribe(() => {
    notifications += 1;
  });

  host.state.records.set(
    "ask-060",
    record("ask-060", {
      status: "done",
      answer: "updated on host",
      startedAt: 1060,
      finishedAt: 2060,
    }),
  );
  const savesBeforeChange = cache.state.saves;
  await store.refreshAll();
  assert.equal(notifications, 1);
  assert.equal(cache.state.saves, savesBeforeChange + 1);
  const afterChange = new Map(store.records().map((item) => [item.id, item]));
  assert.equal(afterChange.get("ask-060").answer, "updated on host");
  for (const [id, value] of before) {
    if (id === "ask-060") continue;
    assert.equal(afterChange.get(id), value, id);
  }

  notifications = 0;
  const savesBeforeNoop = cache.state.saves;
  await store.refreshAll();
  assert.equal(notifications, 1);
  assert.equal(cache.state.saves, savesBeforeNoop);
  for (const [id, value] of afterChange) {
    assert.equal(store.find(id), value, id);
  }
  unsubscribe();
  store.dispose();
});

test("a long unchanged list refresh stays fast and notifies once", async () => {
  const host = fakeHost();
  const total = 1600;
  for (let index = 1; index <= total; index += 1) {
    const id = `ask-${String(index).padStart(4, "0")}`;
    host.state.records.set(
      id,
      record(id, {
        status: index % 5 === 0 ? "running" : "done",
        answer: "a".repeat(40),
        startedAt: 100_000 - index,
        finishedAt: index % 5 === 0 ? null : 200_000 - index,
      }),
    );
  }
  const { store } = makeStore(host, { recordLimit: 10 * 1024 * 1024 });
  let notifications = 0;
  const unsubscribe = store.subscribe(() => {
    notifications += 1;
  });
  const startedAt = performance.now();
  await store.refreshAll();
  const elapsed = performance.now() - startedAt;
  assert.equal(store.records().length, total);
  assert.equal(notifications, 1);
  assert.ok(elapsed < 1500, `long refresh took ${elapsed.toFixed(1)}ms`);
  notifications = 0;
  await store.refreshAll();
  assert.equal(notifications, 1);
  unsubscribe();
  store.dispose();
});

test("ensureAll throttles the cross-session list read", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  store.ensureAll();
  await tick();
  store.ensureAll();
  await tick();
  const reads = host.state.calls.filter((item) => item.path === ASK_RECORDS_PATH);
  assert.equal(reads.length, 1);
  store.dispose();
});

test("usage asks the host with the configured cap", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  const used = await store.usage();
  assert.deepEqual(used, { bytes: 12, count: 0 });
  const call = host.state.calls.find((item) => item.path === ASK_USAGE_PATH);
  assert.equal(JSON.parse(call.body).recordLimitBytes, 1024 * 1024);
  store.dispose();
});

test("clearing deletes the host records and the cache", async () => {
  const host = fakeHost();
  const { store, cache } = makeStore(host);
  store.ask("s1", "why?");
  await tick();
  await store.clearRecords();
  assert.deepEqual(store.records(), []);
  assert.equal(cache.state.clears, 1);
  store.dispose();
});

test("a cleared event empties the cache without a request", () => {
  const host = fakeHost();
  const cache = fakeCache([record("ask-1", { status: "done" })]);
  const { store } = makeStore(host, { cache });
  host.state.emit({ type: ASK_EVENTS.cleared });
  assert.deepEqual(store.records(), []);
  assert.equal(cache.state.clears, 1);
  store.dispose();
});

test("a follow-up moves the thread to the top", () => {
  const host = fakeHost();
  const cache = fakeCache([
    record("ask-new", { startedAt: 300 }),
    record("ask-old", { startedAt: 100 }),
  ]);
  const { store } = makeStore(host, { cache });

  host.state.emit({
    type: ASK_EVENTS.record,
    record: record("ask-old", { startedAt: 400, question: "next", answer: "" }),
  });
  assert.deepEqual(
    store.records().map((item) => item.id),
    ["ask-old", "ask-new"],
  );
  store.dispose();
});

test("hello adopts a host settle instead of marking the row aborted", () => {
  const host = fakeHost();
  const cache = fakeCache([
    record("ask-1", { status: "running", startedAt: 10, answer: "half" }),
  ]);
  const { store } = makeStore(host, { cache });

  host.state.emit({
    type: ASK_EVENTS.hello,
    runningIds: [],
    settled: [{ id: "ask-1", status: "done", finishedAt: 1234 }],
    counts: { global: 0, sessions: {} },
  });
  const row = store.find("ask-1");
  assert.equal(row.status, "done");
  assert.equal(row.answer, "half");
  assert.equal(row.finishedAt, 1234);
  store.dispose();
});

test("a refused ask marks the optimistic row with the host text", async () => {
  const host = fakeHost();
  host.state.askStatus = 409;
  host.state.askError = "the side-question concurrency limit was reached";
  const { store } = makeStore(host);
  const created = store.ask("s1", "why?");
  await tick();
  const failed = store.find(created.id);
  assert.equal(failed.status, "error");
  assert.match(failed.error, /concurrency limit/u);
  store.dispose();
});

test("dispose closes the channel and leaves the host records alone", async () => {
  const host = fakeHost();
  const { store, cache } = makeStore(host);
  store.ask("s1", "why?");
  await tick();
  store.dispose();
  assert.equal(host.state.closed, true);
  assert.equal(cache.state.saves > 0, true);
  assert.equal(
    host.state.calls.some((item) => item.path === ASK_STOP_PATH),
    false,
  );
});

test("the activity snapshot reports running counts and the last settle", async () => {
  const activities = [];
  const host = fakeHost();
  const { store } = makeStore(host, { onActivity: (value) => activities.push(value) });
  const created = store.ask("s1", "why?");
  await tick();
  assert.deepEqual(activities.at(-1).sessions, { s1: 1 });
  host.state.emit({
    type: ASK_EVENTS.record,
    record: { ...store.find(created.id), status: "done", finishedAt: 2000 },
  });
  const last = activities.at(-1);
  assert.deepEqual(last.sessions, {});
  assert.equal(last.settled.id, created.id);
  assert.equal(last.settled.status, "done");
  store.dispose();
});

test("the ask response does not erase deltas that arrived first", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  let release;
  host.state.askGate = new Promise((resolve) => {
    release = resolve;
  });
  const created = store.ask("s1", "why?");
  await tick();
  host.state.emit({ type: ASK_EVENTS.delta, id: created.id, text: "fresh" });
  release();
  await tick();
  assert.equal(store.find(created.id).answer, "fresh");
  assert.equal(store.find(created.id).status, "running");
  store.dispose();
});

test("the ask response does not erase a retry the channel published first", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  let release;
  host.state.askGate = new Promise((resolve) => {
    release = resolve;
  });
  const created = store.ask("s1", "why?");
  await tick();
  host.state.emit({
    type: ASK_EVENTS.record,
    record: {
      ...store.find(created.id),
      answer: "",
      reasoning: "",
      usage: null,
      retry: {
        retry: 1,
        mode: "normal",
        maxRetries: 5,
        delayMs: 500,
        failure: { code: "RATE_LIMIT", message: "busy" },
        state: "scheduled",
        scheduledAt: 1000,
      },
    },
  });
  release();
  await tick();

  const record = store.find(created.id);
  assert.equal(record.status, "running");
  assert.equal(record.retry.state, "scheduled");
  assert.equal(record.retry.retry, 1);
  store.dispose();
});

test("the ask response does not revive a record that already settled", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  let release;
  host.state.askGate = new Promise((resolve) => {
    release = resolve;
  });
  const created = store.ask("s1", "why?");
  await tick();
  host.state.emit({
    type: ASK_EVENTS.record,
    record: { ...store.find(created.id), status: "done", answer: "done", finishedAt: 1500 },
  });
  release();
  await tick();
  assert.equal(store.find(created.id).status, "done");
  assert.equal(store.find(created.id).answer, "done");
  store.dispose();
});

test("regenerating an old settled record accepts the host reset", async () => {
  const host = fakeHost();
  const { store } = makeStore(host);
  const created = store.ask("s1", "why?");
  await tick();
  host.state.records.set(created.id, {
    ...created,
    answer: "old",
    status: "done",
    finishedAt: 100,
  });
  host.state.emit({ type: ASK_EVENTS.record, record: host.state.records.get(created.id) });
  await store.regenerate("s1", created.id, "");
  assert.equal(store.find(created.id).status, "running");
  assert.equal(store.find(created.id).answer, "");
  store.dispose();
});

test("the event channel retries a failed request and a non-SSE response", async () => {
  const received = [];
  let calls = 0;
  const encoder = new TextEncoder();
  const hello = `data: ${JSON.stringify({
    type: "hello",
    runningIds: [],
    counts: { global: 0, sessions: {} },
  })}\n\n`;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) return { ok: false, status: 404, body: null };
    if (calls === 2) {
      // The SPA fallback answers with HTML and no event frame.
      return {
        ok: true,
        status: 200,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode("<html></html>"));
            controller.close();
          },
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(hello));
          controller.close();
        },
      }),
    };
  };
  let resolveHello;
  const helloFrame = new Promise((resolve) => {
    resolveHello = resolve;
  });
  const handle = openAskEvents(
    (payload) => {
      received.push(payload);
      if (payload.type === "hello") resolveHello();
    },
    { fetchImpl, delays: [5, 5, 5] },
  );
  let timer;
  try {
    // Windows floors a 5ms retry timer to about 15.6ms, so a loaded runner
    // can stretch three attempts past any fixed budget; wait for the frame
    // the third attempt carries, and keep a deadline so a channel that stops
    // retrying still fails instead of hanging the file.
    await Promise.race([
      helloFrame,
      new Promise((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("the event channel never reached its third attempt")),
          2000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    handle.close();
  }
  assert.ok(calls >= 3);
  assert.equal(received[0]?.type, "hello");
});
