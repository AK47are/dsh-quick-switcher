import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createAskJobs } from "../src/modules/ask/jobs.js";
import { ASK_EVENTS } from "../src/modules/ask/shared.js";

function record(id, overrides = {}) {
  return {
    id,
    sessionId: "s1",
    question: "why?",
    answer: "",
    reasoning: "",
    includeAttachments: true,
    choice: { provider: "", model: "", effort: "lowest" },
    provider: "p",
    model: "m",
    effort: "",
    effortName: "",
    usage: null,
    status: "running",
    error: null,
    atSeq: 4,
    startedAt: 1,
    finishedAt: null,
    ...overrides,
  };
}

function fakeRecords() {
  const map = new Map();
  const trims = [];
  return {
    map,
    trims,
    put: async (item) => {
      map.set(item.id, item);
      return item;
    },
    get: (id) => map.get(id) ?? null,
    trim: async (limit) => {
      trims.push(limit);
    },
    clear: async () => {
      const count = map.size;
      map.clear();
      return count;
    },
  };
}

function fakeResponse() {
  const response = new EventEmitter();
  response.chunks = [];
  response.ended = false;
  response.writeHead = () => {};
  response.flushHeaders = () => {};
  response.write = (chunk) => {
    response.chunks.push(chunk);
    return true;
  };
  response.end = () => {
    response.ended = true;
  };
  return response;
}

function eventsOf(response) {
  return response.chunks
    .join("")
    .split("\n\n")
    .filter((block) => block !== "" && !block.startsWith(":"))
    .map((block) => JSON.parse(block.slice(5)));
}

const noLog = { warn() {}, error() {}, info() {} };
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function scriptedLlm(chunks) {
  return {
    stream() {
      return (async function* stream() {
        for (const chunk of chunks) yield chunk;
      })();
    },
  };
}

test("the global and per-session caps gate a start", () => {
  const llm = {
    stream() {
      return (async function* stream() {
        await new Promise(() => {});
      })();
    },
  };
  const jobs = createAskJobs({ records: fakeRecords(), llm, log: noLog });
  assert.equal(jobs.canStart("s1", { maxConcurrent: 10, maxPerSession: 3 }), true);
  jobs.start({
    record: record("ask-1"),
    messages: [],
    selection: { provider: "p", model: "m" },
    caps: { maxConcurrent: 10, maxPerSession: 1 },
    limit: 1024,
  });
  assert.equal(jobs.canStart("s1", { maxConcurrent: 10, maxPerSession: 1 }), false);
  assert.equal(jobs.canStart("s2", { maxConcurrent: 10, maxPerSession: 1 }), true);
  assert.equal(jobs.canStart("s2", { maxConcurrent: 1, maxPerSession: 1 }), false);
  jobs.dispose();
});

test("a job streams into its record and settles on the channel", async () => {
  const records = fakeRecords();
  const settled = [];
  const jobs = createAskJobs({
    records,
    llm: scriptedLlm([
      { type: "text-delta", text: "hello" },
      { type: "reasoning-delta", text: "think" },
      { type: "usage", usage: { inputTokens: 1 } },
      { type: "finish", reason: "stop" },
    ]),
    log: noLog,
    emitSettled: (summary) => settled.push(summary),
  });
  const response = fakeResponse();
  jobs.attach(response);

  const live = record("ask-1");
  assert.equal(
    jobs.start({
      record: live,
      messages: [],
      selection: { provider: "p", model: "m" },
      caps: { maxConcurrent: 10, maxPerSession: 3 },
      limit: 1024,
    }),
    true,
  );
  await tick(20);

  const saved = records.map.get("ask-1");
  assert.equal(saved.status, "done");
  assert.equal(saved.answer, "hello");
  assert.equal(saved.reasoning, "think");
  assert.deepEqual(saved.usage, { inputTokens: 1 });
  assert.ok(Number.isFinite(saved.finishedAt));
  assert.equal(settled.length, 1);
  assert.equal(settled[0].id, "ask-1");
  assert.equal(jobs.counts().global, 0);
  assert.deepEqual(records.trims, [1024]);

  const events = eventsOf(response);
  assert.deepEqual(
    events.map((event) => event.type),
    ["hello", "delta", "reasoning", "record", "record"],
  );
  assert.deepEqual(events[0].runningIds, []);
  assert.equal(events[1].text, "hello");
  assert.equal(events.at(-1).record.status, "done");

  const late = fakeResponse();
  jobs.attach(late);
  const lateEvents = eventsOf(late);
  assert.equal(lateEvents[0].settled[0].id, "ask-1");
  assert.equal(lateEvents[0].settled[0].status, "done");
  jobs.dispose();
});

test("attaching during a run sends the running snapshot, and closing only detaches", async () => {
  const records = fakeRecords();
  const jobs = createAskJobs({
    records,
    llm: {
      stream() {
        return (async function* stream() {
          await new Promise(() => {});
        })();
      },
    },
    log: noLog,
  });
  const first = fakeResponse();
  jobs.attach(first);
  jobs.start({
    record: record("ask-live"),
    messages: [],
    selection: { provider: "p", model: "m" },
    caps: { maxConcurrent: 10, maxPerSession: 3 },
    limit: 1024,
  });

  const late = fakeResponse();
  jobs.attach(late);
  const lateEvents = eventsOf(late);
  assert.deepEqual(lateEvents[0].runningIds, ["ask-live"]);
  assert.equal(lateEvents[1].record.id, "ask-live");
  assert.equal(jobs.counts().global, 1);

  late.emit("close");
  const before = late.chunks.length;
  await tick(5);
  assert.equal(late.chunks.length, before);
  // The task is still running after its observer went away.
  assert.equal(jobs.jobs.has("ask-live"), true);
  await jobs.stop("ask-live");
  assert.equal(records.map.get("ask-live").status, "aborted");
  assert.equal(jobs.jobs.size, 0);
  jobs.dispose();
});

test("stopping a job marks the record aborted and keeps the partial text", async () => {
  const records = fakeRecords();
  const jobs = createAskJobs({
    records,
    llm: {
      stream() {
        return (async function* stream() {
          await new Promise(() => {});
        })();
      },
    },
    log: noLog,
  });
  const live = record("ask-stop");
  jobs.start({
    record: live,
    messages: [],
    selection: { provider: "p", model: "m" },
    caps: { maxConcurrent: 10, maxPerSession: 3 },
    limit: 1024,
  });
  live.answer = "partial";
  const stopped = await jobs.stop("ask-stop");
  assert.equal(stopped.status, "aborted");
  assert.equal(stopped.answer, "partial");
  assert.ok(Number.isFinite(stopped.finishedAt));
  assert.equal(jobs.jobs.size, 0);
  jobs.dispose();
});

test("a peer that closes during the hello frame leaves no heartbeat timer", () => {
  const response = fakeResponse();
  response.write = () => {
    throw new Error("gone");
  };
  const jobs = createAskJobs({ records: fakeRecords(), llm: scriptedLlm([]), log: noLog });
  const subscriber = jobs.attach(response);
  assert.equal(subscriber.closed, true);
  assert.equal(subscriber.timer, null);
  jobs.dispose();
});

test("clearing aborts every job, deletes records, and broadcasts cleared", async () => {
  const records = fakeRecords();
  const jobs = createAskJobs({
    records,
    llm: {
      stream() {
        return (async function* stream() {
          await new Promise(() => {});
        })();
      },
    },
    log: noLog,
  });
  const response = fakeResponse();
  jobs.attach(response);
  jobs.start({
    record: record("ask-clear"),
    messages: [],
    selection: { provider: "p", model: "m" },
    caps: { maxConcurrent: 10, maxPerSession: 3 },
    limit: 1024,
  });
  await jobs.clear();
  assert.equal(jobs.jobs.size, 0);
  assert.equal(records.map.size, 0);
  assert.equal(eventsOf(response).at(-1).type, ASK_EVENTS.cleared);
  jobs.dispose();
});

test("dispose writes the last aborted state before going away", async () => {
  const records = fakeRecords();
  const jobs = createAskJobs({
    records,
    llm: {
      stream() {
        return (async function* stream() {
          await new Promise(() => {});
        })();
      },
    },
    log: noLog,
  });
  jobs.start({
    record: record("ask-unload"),
    messages: [],
    selection: { provider: "p", model: "m" },
    caps: { maxConcurrent: 10, maxPerSession: 3 },
    limit: 1024,
  });
  await jobs.dispose();
  assert.equal(records.map.get("ask-unload").status, "aborted");
  assert.equal(jobs.jobs.size, 0);
});
