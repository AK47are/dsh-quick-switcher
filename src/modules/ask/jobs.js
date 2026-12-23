/* Host-side side-question tasks and the single event channel they publish on. */

import { ASK_EVENTS, UNLOADED_MESSAGE } from "./shared.js";
import { askRecordTitle, cancelledAskRetry } from "./record.js";
import {
  cancellableDelay,
  planRetry,
  readProviderRetryPolicy,
  retryFailureOf,
  retryFailureText,
  retryStateOf,
} from "./retry.js";

/** Write rate while an answer streams; every chunk still lands in memory. */
export const ASK_PERSIST_MS = 1000;

/** How often an idle event connection is pinged so a dead peer is noticed. */
const SSE_HEARTBEAT_MS = 20000;

/** How many settled summaries a reconnecting page gets to reconcile its cache. */
const MAX_SETTLED_HISTORY = 64;

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/** The small summary the settle publish point carries. */
export function settledSummary(record) {
  return {
    id: record.id,
    sessionId: record.sessionId,
    status: record.status,
    // The title is the first question; a follow-up must not rename the row in
    // a notification that points at the whole thread.
    question: askRecordTitle(record),
    finishedAt: record.finishedAt,
  };
}

/**
 * Create the host task registry and its event hub.
 *
 * A task outlives every HTTP response and every page: the response is only an
 * observer. The task owns its own abort controller, so closing the panel or the
 * browser window neither aborts the provider call nor stops the answer from
 * being written to the record file.
 */
export function createAskJobs({
  records,
  llm,
  log = console,
  emitSettled = null,
  now = Date.now,
  heartbeatMs = SSE_HEARTBEAT_MS,
} = {}) {
  /** @type {Map<string, object>} */
  const jobs = new Map();
  /** @type {Set<object>} */
  const subscribers = new Set();
  /** @type {Map<string, object>} */
  const settled = new Map();
  let disposed = false;
  const policyWarnings = new Set();

  /**
   * Read the provider policy once per start, warning once per problem.
   *
   * A missing method is how an older DSH build looks; the side question then
   * keeps its historical single-attempt behavior. A policy that is present but
   * unreadable or malformed is a real anomaly, so it must leave a log instead
   * of silently dropping recovery. The set keeps a batch of questions from
   * repeating the same line.
   */
  function providerPolicyOf(provider) {
    return readProviderRetryPolicy(llm, provider, (problem, error) => {
      if (policyWarnings.has(problem)) return;
      policyWarnings.add(problem);
      if (problem === "missing") {
        log.warn?.(
          "[dsh-quick-switcher:ask] this DSH build exposes no provider retry policy; side questions will not retry",
        );
      } else if (problem === "invalid") {
        log.warn?.(
          "[dsh-quick-switcher:ask] the provider retry policy is invalid; side questions will not retry",
        );
      } else {
        log.warn?.(
          "[dsh-quick-switcher:ask] could not read the provider retry policy; side questions will not retry",
          error,
        );
      }
    });
  }

  function rememberSettled(record) {
    settled.delete(record.id);
    settled.set(record.id, settledSummary(record));
    while (settled.size > MAX_SETTLED_HISTORY) {
      const oldest = settled.keys().next().value;
      if (oldest === undefined) break;
      settled.delete(oldest);
    }
  }

  function counts() {
    const sessions = {};
    for (const job of jobs.values()) {
      const id = job.record.sessionId;
      sessions[id] = (sessions[id] ?? 0) + 1;
    }
    return { global: jobs.size, sessions };
  }

  function canStart(sessionId, caps) {
    const maxConcurrent =
      Number.isSafeInteger(caps?.maxConcurrent) && caps.maxConcurrent > 0
        ? caps.maxConcurrent
        : 10;
    const maxPerSession =
      Number.isSafeInteger(caps?.maxPerSession) && caps.maxPerSession > 0
        ? caps.maxPerSession
        : 3;
    if (jobs.size >= maxConcurrent) return false;
    let sessionCount = 0;
    for (const job of jobs.values()) {
      if (job.record.sessionId === sessionId) sessionCount += 1;
    }
    return sessionCount < maxPerSession;
  }

  function sendTo(subscriber, payload) {
    if (subscriber.closed) return;
    try {
      subscriber.response.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      detach(subscriber);
    }
  }

  function broadcast(payload) {
    for (const subscriber of [...subscribers]) sendTo(subscriber, payload);
  }

  function detach(subscriber) {
    if (subscriber.closed) return;
    subscriber.closed = true;
    if (subscriber.timer !== null) clearInterval(subscriber.timer);
    subscriber.timer = null;
    subscribers.delete(subscriber);
  }

  /**
   * Attach one SSE response to the channel.
   *
   * On connect the client learns which records are actually running and gets a
   * full snapshot of each, so a reconnecting page can settle cached rows the
   * host no longer owns before applying new text.
   */
  function attach(response) {
    const subscriber = { response, closed: false, timer: null };
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    response.flushHeaders?.();
    subscribers.add(subscriber);
    // Register before the snapshot writes: a peer that disappears during the
    // hello frame must not leave a heartbeat interval behind.
    response.on("close", () => detach(subscriber));
    sendTo(subscriber, {
      type: ASK_EVENTS.hello,
      runningIds: [...jobs.keys()],
      settled: [...settled.values()],
      counts: counts(),
    });
    for (const job of jobs.values()) {
      sendTo(subscriber, { type: ASK_EVENTS.record, record: job.record });
    }
    if (subscriber.closed) return subscriber;
    subscriber.timer = setInterval(() => {
      if (subscriber.closed) return;
      try {
        subscriber.response.write(": ping\n\n");
      } catch {
        detach(subscriber);
      }
    }, heartbeatMs);
    if (typeof subscriber.timer?.unref === "function") subscriber.timer.unref();
    return subscriber;
  }

  function enqueueWrite(job) {
    job.writes = job.writes
      .then(() => records.put({ ...job.record }))
      .catch((error) => {
        log.warn?.("[dsh-quick-switcher:ask] could not write a side-question record", error);
        return null;
      });
    return job.writes;
  }

  function persist(job, force) {
    if (job.settled && force !== true) return;
    if (!force && now() - job.persistAt < ASK_PERSIST_MS) return;
    job.persistAt = now();
    void enqueueWrite(job);
  }

  function flush(job) {
    return enqueueWrite(job);
  }

  async function trimToLimit(job) {
    try {
      await records.trim(job.limit);
    } catch (error) {
      log.warn?.("[dsh-quick-switcher:ask] could not trim side-question records", error);
    }
  }

  async function settle(job, status, error) {
    if (job.settled) return;
    job.settled = true;
    jobs.delete(job.record.id);
    // A retry that was only scheduled can never start once the record settles.
    // Resetting the field here covers every settle path, including one that runs
    // while the backoff timer is still pending.
    job.record = cancelledAskRetry({
      ...job.record,
      status,
      error,
      finishedAt: now(),
    });
    await flush(job);
    await trimToLimit(job);
    rememberSettled(job.record);
    broadcast({ type: ASK_EVENTS.record, record: job.record });
    emitSettled?.(settledSummary(job.record));
  }

  /**
   * Stream one side question, retrying the provider call under its own policy.
   *
   * The request is rebuilt from the same messages, provider, model, and level on
   * every attempt: a retry recovers the request that failed, it does not re-read
   * the session or the settings. A retryable failure discards the partial answer
   * and reasoning before the wait, publishes the scheduled retry, waits
   * cancellably, publishes the started state, and streams again.
   */
  async function run(job) {
    const { record, selection } = job;
    let retry = 0;
    for (;;) {
      const options = {
        provider: selection.provider,
        model: selection.model,
        messages: job.messages,
        sessionId: record.sessionId,
        signal: job.controller.signal,
      };
      if (selection.reasoningEffort !== undefined) {
        options.reasoningEffort = selection.reasoningEffort;
      }
      let failure = null;
      try {
        for await (const chunk of llm.stream(options)) {
          if (job.settled) return;
          if (chunk === null || typeof chunk !== "object") continue;
          if (chunk.type === "text-delta" && typeof chunk.text === "string" && chunk.text !== "") {
            record.answer += chunk.text;
            broadcast({ type: ASK_EVENTS.delta, id: record.id, text: chunk.text });
            persist(job, false);
            continue;
          }
          if (
            chunk.type === "reasoning-delta" &&
            typeof chunk.text === "string" &&
            chunk.text !== ""
          ) {
            record.reasoning += chunk.text;
            broadcast({ type: ASK_EVENTS.reasoning, id: record.id, text: chunk.text });
            persist(job, false);
            continue;
          }
          if (chunk.type === "usage") {
            record.usage = chunk.usage ?? null;
            persist(job, true);
            broadcast({ type: ASK_EVENTS.record, record });
            continue;
          }
          if (chunk.type === "finish") {
            failure = retryFailureOf(chunk.reason);
          }
        }
      } catch (error) {
        if (job.settled || job.controller.signal.aborted) return;
        await settle(job, "error", messageOf(error));
        return;
      }
      if (job.settled) return;
      if (failure === null) {
        await settle(job, "done", null);
        return;
      }
      const plan = planRetry({ policy: job.retryPolicy, failure, retry: retry + 1 });
      if (plan === null) {
        await settle(job, "error", retryFailureText(failure));
        return;
      }
      retry = plan.retry;
      // A failed attempt never becomes a partial answer: the official loop
      // discards it, so the record clears the text and usage it had accumulated.
      record.answer = "";
      record.reasoning = "";
      record.usage = null;
      record.retry = retryStateOf({
        plan,
        policy: job.retryPolicy,
        failure,
        scheduledAt: now(),
      });
      // Durable before the wait: a crash during backoff must not lose the
      // scheduled retry, and the client should see the state the file holds.
      await flush(job);
      if (job.settled) return;
      broadcast({ type: ASK_EVENTS.record, record });
      if (!(await cancellableDelay(plan.delayMs, job.controller.signal))) return;
      if (job.settled) return;
      record.retry = { ...record.retry, state: "started" };
      await flush(job);
      if (job.settled) return;
      broadcast({ type: ASK_EVENTS.record, record });
    }
  }

  function start({ record, messages, selection, limit, caps }) {
    if (disposed) return false;
    if (jobs.has(record.id)) return false;
    if (!canStart(record.sessionId, caps)) return false;
    const job = {
      record,
      messages,
      selection,
      limit,
      // Captured once, like the official prepared call: a retry must send the
      // request the first attempt sent, even if provider settings change while
      // the task is waiting out its backoff.
      retryPolicy: providerPolicyOf(selection.provider),
      controller: new AbortController(),
      settled: false,
      persistAt: -Infinity,
      writes: Promise.resolve(),
    };
    jobs.set(record.id, job);
    // Announce the running snapshot as soon as the task exists so other pages
    // can show a new cross-session record without polling the full list.
    broadcast({ type: ASK_EVENTS.record, record });
    void run(job);
    return true;
  }

  async function stop(id) {
    const job = jobs.get(id);
    if (job === undefined) return records.get(id);
    job.settled = true;
    jobs.delete(id);
    job.controller.abort(new Error("stopped by the user"));
    job.record = cancelledAskRetry({
      ...job.record,
      status: "aborted",
      finishedAt: now(),
    });
    await flush(job);
    await trimToLimit(job);
    rememberSettled(job.record);
    broadcast({ type: ASK_EVENTS.record, record: job.record });
    emitSettled?.(settledSummary(job.record));
    return job.record;
  }

  /** Abort every task, optionally writing its aborted state before it is lost. */
  async function abortAll({ persist: shouldPersist = true } = {}) {
    const pending = [];
    for (const job of [...jobs.values()]) {
      job.settled = true;
      jobs.delete(job.record.id);
      job.controller.abort(new Error(UNLOADED_MESSAGE));
      job.record = cancelledAskRetry({
        ...job.record,
        status: "aborted",
        finishedAt: now(),
      });
      pending.push(shouldPersist ? flush(job) : job.writes);
    }
    await Promise.all(pending);
  }

  async function clear() {
    await abortAll({ persist: false });
    settled.clear();
    await records.clear();
    broadcast({ type: ASK_EVENTS.cleared });
  }

  async function dispose() {
    if (disposed) return;
    disposed = true;
    for (const subscriber of [...subscribers]) {
      detach(subscriber);
      try {
        subscriber.response.end();
      } catch {
        // The peer is already gone.
      }
    }
    await abortAll({ persist: true });
    return Promise.resolve();
  }

  return {
    attach,
    broadcast,
    canStart,
    clear,
    counts,
    dispose,
    start,
    stop,
    jobs,
  };
}
