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
    retry: null,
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

/**
 * An llm double with one provider policy and one script per attempt.
 *
 * The last script repeats if the loop asks for more attempts than the test
 * listed, which keeps an unexpected extra retry from hanging the suite.
 */
function retryingLlm(policy, scripts) {
  const requests = [];
  let attempt = 0;
  return {
    requests,
    providerRetryPolicy: () => policy,
    stream(options) {
      requests.push(options);
      const script = scripts[Math.min(attempt, scripts.length - 1)] ?? [];
      attempt += 1;
      return (async function* stream() {
        for (const chunk of script) yield chunk;
      })();
    },
  };
}

/** Poll until a background job has reached the expected record state. */
async function waitFor(predicate, timeout = 2000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (predicate()) return;
    if (Date.now() >= deadline) throw new Error("timed out waiting for the job");
    await tick(2);
  }
}

function retryPolicy(overrides = {}) {
  return {
    mode: "normal",
    maxRetries: 5,
    retryableCodes: ["RATE_LIMIT", "SERVER"],
    initialDelayMs: 1,
    maxDelayMs: 2,
    jitterRatio: 0,
    ...overrides,
  };
}

function rateLimitChunk(overrides = {}) {
  return {
    type: "finish",
    reason: {
      kind: "error",
      failure: { code: "RATE_LIMIT", message: "busy", ...overrides },
    },
  };
}

/** Start one job with the defaults every retry test shares. */
function startJob(jobs, live, overrides = {}) {
  return jobs.start({
    record: live,
    messages: [],
    selection: { provider: "p", model: "m" },
    caps: { maxConcurrent: 10, maxPerSession: 3 },
    limit: 1024,
    ...overrides,
  });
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
    ["hello", "record", "delta", "reasoning", "record", "record"],
  );
  assert.deepEqual(events[0].runningIds, []);
  // Other pages learn about the running record as soon as the task exists,
  // before the first token or a later settle needs a list refresh.
  assert.equal(events[1].record.status, "running");
  assert.equal(events[1].record.id, "ask-1");
  assert.equal(events[2].text, "hello");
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

test("a retryable failure discards the partial attempt and streams again", async () => {
  const records = fakeRecords();
  const llm = retryingLlm(retryPolicy(), [
    [
      { type: "text-delta", text: "partial" },
      { type: "reasoning-delta", text: "think" },
      { type: "usage", usage: { inputTokens: 9 } },
      rateLimitChunk(),
    ],
    [
      { type: "text-delta", text: "final" },
      { type: "usage", usage: { inputTokens: 3, outputTokens: 4 } },
      { type: "finish", reason: { kind: "stop" } },
    ],
  ]);
  const settled = [];
  const jobs = createAskJobs({
    records,
    llm,
    log: noLog,
    now: () => 1000,
    emitSettled: (summary) => settled.push(summary),
  });
  const response = fakeResponse();
  jobs.attach(response);
  const live = record("ask-retry");
  assert.equal(startJob(jobs, live), true);
  await waitFor(() => records.map.get("ask-retry")?.status === "done");

  const saved = records.map.get("ask-retry");
  assert.equal(saved.answer, "final");
  assert.equal(saved.reasoning, "");
  assert.deepEqual(saved.usage, { inputTokens: 3, outputTokens: 4 });
  assert.deepEqual(saved.retry, {
    retry: 1,
    mode: "normal",
    maxRetries: 5,
    delayMs: 1,
    failure: { code: "RATE_LIMIT", message: "busy" },
    state: "started",
    scheduledAt: 1000,
  });
  assert.equal(saved.error, null);
  assert.equal(settled.length, 1);
  assert.equal(settled[0].status, "done");

  // The retry sends the same request again: same message array, route, and level.
  assert.equal(llm.requests.length, 2);
  assert.equal(llm.requests[1].messages, llm.requests[0].messages);
  assert.equal(llm.requests[1].provider, "p");
  assert.equal(llm.requests[1].model, "m");

  const retryStates = [];
  for (const event of eventsOf(response)) {
    if (event.type !== ASK_EVENTS.record) continue;
    const state = event.record.retry?.state;
    if (state !== undefined && retryStates.at(-1) !== state) retryStates.push(state);
  }
  assert.deepEqual(retryStates, ["scheduled", "started"]);
  jobs.dispose();
});

test("a normal policy refuses a code outside its eligible set", async () => {
  const records = fakeRecords();
  const llm = retryingLlm(retryPolicy(), [
    [
      {
        type: "finish",
        reason: { kind: "error", failure: { code: "AUTH", message: "denied" } },
      },
    ],
  ]);
  const jobs = createAskJobs({ records, llm, log: noLog });
  const live = record("ask-auth");
  startJob(jobs, live);
  await waitFor(() => records.map.get("ask-auth")?.status === "error");

  const saved = records.map.get("ask-auth");
  assert.equal(llm.requests.length, 1);
  assert.equal(saved.error, "denied (AUTH)");
  assert.equal(saved.retry, null);
  jobs.dispose();
});

test("a normal policy stops after its retry budget is spent", async () => {
  const records = fakeRecords();
  const llm = retryingLlm(retryPolicy({ maxRetries: 1 }), [
    [rateLimitChunk()],
    [rateLimitChunk()],
  ]);
  const jobs = createAskJobs({ records, llm, log: noLog, now: () => 1000 });
  startJob(jobs, record("ask-budget"));
  await waitFor(() => records.map.get("ask-budget")?.status === "error");

  const saved = records.map.get("ask-budget");
  assert.equal(llm.requests.length, 2);
  assert.equal(saved.error, "busy (RATE_LIMIT)");
  assert.equal(saved.retry.retry, 1);
  assert.equal(saved.retry.state, "started");
  jobs.dispose();
});

test("always mode retries a code normal mode would refuse", async () => {
  const records = fakeRecords();
  const policy = {
    mode: "always",
    initialDelayMs: 1,
    maxDelayMs: 2,
    jitterRatio: 0,
  };
  const llm = retryingLlm(policy, [
    [
      {
        type: "finish",
        reason: { kind: "error", failure: { code: "AUTH", message: "denied" } },
      },
    ],
    [{ type: "text-delta", text: "ok" }, { type: "finish", reason: { kind: "stop" } }],
  ]);
  const jobs = createAskJobs({ records, llm, log: noLog });
  startJob(jobs, record("ask-always"));
  await waitFor(() => records.map.get("ask-always")?.status === "done");

  const saved = records.map.get("ask-always");
  assert.equal(llm.requests.length, 2);
  assert.equal(saved.answer, "ok");
  assert.equal(saved.retry.mode, "always");
  assert.equal(saved.retry.maxRetries, null);
  jobs.dispose();
});

test("an over-cap provider delay stops normal mode but falls back in always mode", async () => {
  const normalRecords = fakeRecords();
  const normal = retryingLlm(retryPolicy({ maxDelayMs: 2 }), [
    [rateLimitChunk({ providerRetryAfterMs: 60000 })],
  ]);
  const normalJobs = createAskJobs({ records: normalRecords, llm: normal, log: noLog });
  startJob(normalJobs, record("ask-after-normal"));
  await waitFor(() => normalRecords.map.get("ask-after-normal")?.status === "error");
  assert.equal(normal.requests.length, 1);
  assert.equal(normalRecords.map.get("ask-after-normal").retry, null);
  normalJobs.dispose();

  const alwaysRecords = fakeRecords();
  const always = retryingLlm(
    { mode: "always", initialDelayMs: 1, maxDelayMs: 2, jitterRatio: 0 },
    [
      [rateLimitChunk({ providerRetryAfterMs: 60000 })],
      [{ type: "text-delta", text: "ok" }, { type: "finish", reason: { kind: "stop" } }],
    ],
  );
  const alwaysJobs = createAskJobs({ records: alwaysRecords, llm: always, log: noLog });
  startJob(alwaysJobs, record("ask-after-always"));
  await waitFor(() => alwaysRecords.map.get("ask-after-always")?.status === "done");
  assert.equal(always.requests.length, 2);
  // The over-cap instruction cannot terminate an always policy, so the local
  // backoff is used instead.
  assert.equal(alwaysRecords.map.get("ask-after-always").retry.delayMs, 1);
  alwaysJobs.dispose();
});

test("stopping during the backoff cancels the wait and never calls again", async () => {
  const records = fakeRecords();
  const llm = retryingLlm(
    retryPolicy({ initialDelayMs: 60000, maxDelayMs: 60000 }),
    [[rateLimitChunk()]],
  );
  const jobs = createAskJobs({ records, llm, log: noLog });
  const live = record("ask-stop-retry");
  startJob(jobs, live);
  await waitFor(() => live.retry?.state === "scheduled");

  const stopped = await jobs.stop("ask-stop-retry");
  assert.equal(stopped.status, "aborted");
  assert.equal(stopped.retry.state, "cancelled");
  await tick(10);
  assert.equal(llm.requests.length, 1);
  assert.equal(jobs.jobs.size, 0);
  jobs.dispose();
});

test("disposing during the backoff writes a cancelled retry", async () => {
  const records = fakeRecords();
  const llm = retryingLlm(
    retryPolicy({ initialDelayMs: 60000, maxDelayMs: 60000 }),
    [[rateLimitChunk()]],
  );
  const jobs = createAskJobs({ records, llm, log: noLog });
  const live = record("ask-unload-retry");
  startJob(jobs, live);
  await waitFor(() => live.retry?.state === "scheduled");

  await jobs.dispose();
  const saved = records.map.get("ask-unload-retry");
  assert.equal(saved.status, "aborted");
  assert.equal(saved.retry.state, "cancelled");
  assert.equal(llm.requests.length, 1);
});

test("a build without providerRetryPolicy keeps one attempt and warns once", async () => {
  const records = fakeRecords();
  const warnings = [];
  const log = { warn: (...args) => warnings.push(args), error() {}, info() {} };
  let calls = 0;
  const llm = {
    stream() {
      calls += 1;
      return (async function* stream() {
        yield rateLimitChunk();
      })();
    },
  };
  const jobs = createAskJobs({ records, llm, log });
  startJob(jobs, record("ask-no-policy"));
  await waitFor(() => records.map.get("ask-no-policy")?.status === "error");

  assert.equal(calls, 1);
  assert.equal(records.map.get("ask-no-policy").retry, null);
  assert.equal(warnings.length, 1);
  assert.match(String(warnings[0][0]), /no provider retry policy/u);
  jobs.dispose();
});

test("a thrown stream error is terminal, not a retryable failure", async () => {
  const records = fakeRecords();
  let calls = 0;
  const llm = {
    providerRetryPolicy: () => retryPolicy(),
    stream() {
      calls += 1;
      return (async function* stream() {
        throw new Error("iterator broke");
      })();
    },
  };
  const jobs = createAskJobs({ records, llm, log: noLog });
  startJob(jobs, record("ask-thrown"));
  await waitFor(() => records.map.get("ask-thrown")?.status === "error");

  assert.equal(calls, 1);
  assert.equal(records.map.get("ask-thrown").error, "iterator broke");
  assert.equal(records.map.get("ask-thrown").retry, null);
  jobs.dispose();
});
