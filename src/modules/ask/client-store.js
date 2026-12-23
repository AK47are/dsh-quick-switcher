/* Client-side side-question store: the host owns the records, this mirrors them. */

import {
  ASK_APPEND_PATH,
  ASK_CLEAR_PATH,
  ASK_EVENTS,
  ASK_EVENTS_PATH,
  ASK_PATH,
  ASK_RECORDS_PATH,
  ASK_REGENERATE_PATH,
  ASK_RESET_PATH,
  ASK_STOP_PATH,
  ASK_USAGE_PATH,
  FORK_PATH,
} from "./shared.js";
import {
  ASK_MAX_CONCURRENT_DEFAULT,
  ASK_MAX_CONCURRENT_LIMIT,
  ASK_MAX_PER_SESSION_DEFAULT,
  ASK_MAX_PER_SESSION_LIMIT,
  ASK_RECORD_LIMIT_DEFAULT_BYTES,
  askRecordTitle,
  askTurnOf,
  cancelledAskRetry,
  normalizeAskRecord,
  readAskConcurrency,
  readAskRecordLimit,
  trimAskRecordsToLimit,
} from "./record.js";
import { createAskCacheStorage } from "./storage.js";
import { LOWEST_EFFORT } from "./models.js";

/** Re-render rate while an answer streams; text is kept on every chunk. */
export const ASK_DELTA_EMIT_MS = 50;

/** Cache write rate while an answer streams; text is kept on every chunk. */
export const ASK_PERSIST_MS = 1000;

/** How often the panel re-asks the host for the session it is showing. */
export const ASK_SESSION_REFRESH_MS = 1500;

/** Map key for refreshing every session at once instead of one session id. */
const ALL_SESSIONS = Symbol("all-sessions");

function defaultNewId() {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (typeof uuid === "string" && uuid !== "") return `ask-${uuid}`;
  return `ask-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * POST one JSON body; injected by tests. The first parameter is the path and
 * the second a Fetch `RequestInit`, so a fake can answer both GET and POST.
 */
async function defaultRequest(path, init) {
  return fetch(path, init);
}

function postInit(body) {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

/**
 * Open the single event channel.
 *
 * This deliberately reads the stream with `fetch` instead of `EventSource`.
 * A native EventSource fails permanently when the first response is not
 * `text/event-stream` (an old host, a page loaded before the host restarted, or
 * a 404 answered by the SPA fallback), and the detail then waits forever with
 * no reconnection. The fetch loop retries every failure with a bounded backoff,
 * and it is the same transport the side-question request already used.
 */
export const ASK_RECONNECT_MS = Object.freeze([1000, 2000, 5000, 10000, 30000]);

export function openAskEvents(
  onEvent,
  { fetchImpl = globalThis.fetch, delays = ASK_RECONNECT_MS } = {},
) {
  if (typeof fetchImpl !== "function") return { close() {} };
  let closed = false;
  let controller = null;
  let retryTimer = null;
  let attempt = 0;
  let warned = false;

  function schedule(delay) {
    if (closed) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void connect();
    }, delay);
  }

  function dispatch(block) {
    let data = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("data:")) data += line.slice(5).trimStart();
    }
    if (data === "") return;
    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      return;
    }
    onEvent(payload);
  }

  async function connect() {
    if (closed) return;
    controller = new AbortController();
    const signal = controller.signal;
    let received = false;
    try {
      const response = await fetchImpl(ASK_EVENTS_PATH, {
        method: "GET",
        headers: { accept: "text/event-stream" },
        cache: "no-store",
        signal,
      });
      if (response.ok !== true || response.body === null) {
        throw new Error(`HTTP ${String(response.status)}`);
      }
      warned = false;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done || closed) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary;
        while ((boundary = buffer.indexOf("\n\n")) !== -1) {
          dispatch(buffer.slice(0, boundary));
          buffer = buffer.slice(boundary + 2);
          received = true;
        }
      }
      if (closed) return;
      // A stream that ended without being closed by us is a reconnect, not a
      // terminal state; the host's hello and running snapshots reconcile it.
      schedule(delays[Math.min(attempt, delays.length - 1)]);
      if (received) attempt = 0;
      else attempt += 1;
    } catch (error) {
      if (closed || signal.aborted) return;
      // Retrying is silent by design, but the first failure must be visible:
      // a channel that never connects otherwise looks like a slow model.
      if (!warned) {
        warned = true;
        console.error("[dsh-quick-switcher] side question event channel failed", error);
      }
      schedule(delays[Math.min(attempt, delays.length - 1)]);
      attempt += 1;
    } finally {
      if (controller !== null && controller.signal === signal) controller = null;
    }
  }

  void connect();

  return {
    close() {
      closed = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      retryTimer = null;
      controller?.abort();
      controller = null;
    },
  };
}

/** Turn one thrown or response value into readable text for the error path. */
function messageOf(error) {
  if (error instanceof Error) return error.message;
  try {
    return String(error);
  } catch {
    return "unknown error";
  }
}

/** Ask the host why a request was refused; its message is the only explanation. */
async function refusalOf(response) {
  try {
    const payload = await response.json();
    if (typeof payload?.error === "string" && payload.error !== "") return payload.error;
  } catch {
    // A non-JSON body falls through to the status line.
  }
  return `HTTP ${String(response.status)}`;
}

/** Parse one successful JSON response, or throw the host's refusal text. */
async function payloadOf(response) {
  if (response.ok !== true) throw new Error(await refusalOf(response));
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function settledSummary(record) {
  return {
    id: record.id,
    sessionId: record.sessionId,
    status: record.status,
    question: askRecordTitle(record),
    finishedAt: record.finishedAt,
  };
}

/**
 * Compare two normalized records field by field without serializing them.
 *
 * A refresh list can hold hundreds of rows with answers up to hundreds of
 * thousands of characters. Replacing a row with an equal copy would needlessly
 * invalidate the projection and rewrite the cache, so equality is checked by
 * value over the arrays and plain objects a normalized record contains.
 */
function sameStoredValue(left, right) {
  if (Object.is(left, right)) return true;
  if (typeof left !== typeof right || left === null || right === null) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    for (let index = 0; index < left.length; index += 1) {
      if (!sameStoredValue(left[index], right[index])) return false;
    }
    return true;
  }
  if (typeof left !== "object") return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key) || !sameStoredValue(left[key], right[key])) return false;
  }
  return true;
}

/**
 * Create the side-question store.
 *
 * The host is authoritative; this store is a cache plus a command surface. It
 * opens one event connection at load, mirrors the host list into
 * `localStorage`, and posts the user's actions to the host. Closing the panel or
 * the page never aborts a host task, so the only stop paths are the explicit
 * stop action, clearing records, and the host shutting down.
 */
export function createAskStore({
  request = defaultRequest,
  openEvents = openAskEvents,
  cache = createAskCacheStorage(),
  now = Date.now,
  translate = (key) => key,
  includeAttachments = () => true,
  selection = () => ({}),
  caps = () => ({}),
  recordLimit = () => ASK_RECORD_LIMIT_DEFAULT_BYTES,
  newId = defaultNewId,
  eventTarget = globalThis,
  onActivity = null,
} = {}) {
  /** Newest first. Every mutation replaces the record object, never edits it. */
  const items = [];
  const listeners = new Set();
  const counts = { global: 0, sessions: new Map() };
  const lastRefresh = new Map();
  const refreshing = new Map();
  /** Records whose create or regenerate POST has not settled yet. */
  const pending = new Set();
  /**
   * Monotonic client clock for state the host list may not reflect yet.
   *
   * `mutatedAt` records when each row last changed locally through an event, a
   * POST response, or an optimistic edit. A refresh captures the clock before
   * sending its GET. The host samples the list at some unknown point between
   * that send and the response, so a row mutated after the capture can be newer
   * than the snapshot and the snapshot must not overwrite or remove it.
   *
   * `snapshotSeq` stamps each row with the highest refresh generation that has
   * applied a snapshot decision to it. A session refresh and a full refresh
   * overlap, and their responses can arrive in either order; an older request
   * must not replace what a newer request already established. `clearedAt` is
   * the clock value of the last local clear, so a snapshot requested before it
   * cannot resurrect removed rows.
   */
  let mutationClock = 0;
  const mutatedAt = new Map();
  const snapshotSeq = new Map();
  let refreshGeneration = 0;
  let countsGeneration = 0;
  let countsMutationClock = -1;
  let clearedAt = 0;
  let disposed = false;
  let lastDeltaEmit = -Infinity;
  let lastPersistAt = -Infinity;
  let lastSettled = null;

  for (const record of cache.load()) items.push(record);
  recount();

  function readLimit() {
    try {
      return readAskRecordLimit(recordLimit());
    } catch (error) {
      console.error("[dsh-quick-switcher] side question record limit reader failed", error);
      return ASK_RECORD_LIMIT_DEFAULT_BYTES;
    }
  }

  function readCaps() {
    let raw;
    try {
      raw = caps();
    } catch (error) {
      console.error("[dsh-quick-switcher] side question concurrency reader failed", error);
      raw = undefined;
    }
    return {
      maxConcurrent: readAskConcurrency(
        raw?.maxConcurrent,
        ASK_MAX_CONCURRENT_DEFAULT,
        ASK_MAX_CONCURRENT_LIMIT,
      ),
      maxPerSession: readAskConcurrency(
        raw?.maxPerSession,
        ASK_MAX_PER_SESSION_DEFAULT,
        ASK_MAX_PER_SESSION_LIMIT,
      ),
    };
  }

  function emit() {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("[dsh-quick-switcher] side question listener failed", error);
      }
    }
  }

  function find(id) {
    return items.find((item) => item.id === id) ?? null;
  }

  /** Mark one row as locally changed at the current point on the clock. */
  function markMutated(id) {
    mutationClock += 1;
    mutatedAt.set(id, mutationClock);
  }

  /** Advance the clock for a host sync that can affect running counts. */
  function markClock() {
    mutationClock += 1;
  }

  /** Record a clear that completed locally, independent of any list snapshot. */
  function markCleared() {
    mutationClock += 1;
    clearedAt = mutationClock;
    mutatedAt.clear();
    snapshotSeq.clear();
  }

  function entriesOf(sessionId) {
    if (typeof sessionId !== "string" || sessionId === "") return [];
    return items.filter((item) => item.sessionId === sessionId);
  }

  function recount() {
    counts.global = 0;
    counts.sessions.clear();
    for (const record of items) {
      if (record.status !== "running") continue;
      counts.global += 1;
      counts.sessions.set(record.sessionId, (counts.sessions.get(record.sessionId) ?? 0) + 1);
    }
  }

  function adjustCounts(previous, next) {
    if (previous?.status === "running") {
      const value = (counts.sessions.get(previous.sessionId) ?? 0) - 1;
      if (value <= 0) counts.sessions.delete(previous.sessionId);
      else counts.sessions.set(previous.sessionId, value);
      counts.global = Math.max(0, counts.global - 1);
    }
    if (next?.status === "running") {
      counts.sessions.set(next.sessionId, (counts.sessions.get(next.sessionId) ?? 0) + 1);
      counts.global += 1;
    }
  }

  function setCountsFromHost(value) {
    counts.global = Number.isSafeInteger(value?.global) && value.global > 0 ? value.global : 0;
    counts.sessions.clear();
    if (value?.sessions !== null && typeof value?.sessions === "object") {
      for (const [sessionId, count] of Object.entries(value.sessions)) {
        if (Number.isSafeInteger(count) && count > 0) counts.sessions.set(sessionId, count);
      }
    }
  }

  function publishActivity() {
    if (typeof onActivity !== "function") return;
    const sessions = {};
    for (const [sessionId, count] of counts.sessions) sessions[sessionId] = count;
    onActivity({ sessions, settled: lastSettled });
  }

  function persistNow() {
    if (disposed) return;
    // The in-memory list is the shared projection of every host record this
    // page knows about; the browser document is only a reload cache with a
    // smaller, UTF-16-measured budget. Trim the saved copy alone so evicting
    // cache rows never hides settled records the host still owns.
    cache.save(trimAskRecordsToLimit(items, readLimit()));
    lastPersistAt = now();
  }

  function persistStreaming() {
    if (disposed) return;
    const at = now();
    if (at - lastPersistAt < ASK_PERSIST_MS) return;
    persistNow();
  }

  const pageDocument = eventTarget?.document ?? null;
  function flushNow() {
    persistNow();
  }
  function flushWhenHidden() {
    if (pageDocument?.visibilityState === "hidden") persistNow();
  }
  const canListen =
    pageDocument !== null &&
    typeof eventTarget?.addEventListener === "function" &&
    typeof pageDocument.addEventListener === "function";
  if (canListen) {
    eventTarget.addEventListener("pagehide", flushNow);
    pageDocument.addEventListener("visibilitychange", flushWhenHidden);
  }
  function removePageListeners() {
    if (!canListen) return;
    eventTarget.removeEventListener?.("pagehide", flushNow);
    pageDocument.removeEventListener?.("visibilitychange", flushWhenHidden);
  }

  function captureChoice() {
    let raw;
    try {
      raw = selection();
    } catch (error) {
      console.error("[dsh-quick-switcher] side question selection reader failed", error);
      raw = undefined;
    }
    const provider = typeof raw?.provider === "string" ? raw.provider.trim() : "";
    const model = typeof raw?.model === "string" ? raw.model.trim() : "";
    const effort = typeof raw?.effort === "string" && raw.effort !== "" ? raw.effort : LOWEST_EFFORT;
    if (provider === "" || model === "") return { provider: "", model: "", effort };
    return { provider, model, effort };
  }

  function createRecord(sessionId, question) {
    return {
      id: newId(),
      sessionId,
      question,
      answer: "",
      reasoning: "",
      includeAttachments: includeAttachments() !== false,
      choice: captureChoice(),
      provider: "",
      model: "",
      effort: "",
      effortName: "",
      usage: null,
      status: "running",
      error: null,
      atSeq: null,
      startedAt: now(),
      finishedAt: null,
      history: [],
      retry: null,
    };
  }

  function bodyOf(record, context) {
    const limit = readLimit();
    const values = readCaps();
    const body = {
      recordId: record.id,
      sessionId: record.sessionId,
      question: record.question,
      includeAttachments: record.includeAttachments,
      reasoningEffort: record.choice.effort,
      maxConcurrent: values.maxConcurrent,
      maxPerSession: values.maxPerSession,
      recordLimitBytes: limit,
    };
    if (record.choice.provider !== "") {
      body.provider = record.choice.provider;
      body.model = record.choice.model;
    }
    if (typeof context === "string" && context !== "") body.context = context;
    return body;
  }

  function regenerateBody(record, context) {
    const body = bodyOf(record, context);
    delete body.recordId;
    delete body.sessionId;
    delete body.question;
    body.id = record.id;
    return body;
  }

  /** Keep the newest started turn first; a follow-up resets `startedAt`. */
  function sortItems() {
    items.sort((left, right) => (right.startedAt ?? 0) - (left.startedAt ?? 0));
  }

  /**
   * Replace or insert one authoritative record and keep the counts in step.
   *
   * A snapshot application is still an authoritative host row, but it is not a
   * local mutation: an older snapshot response may not claim to be newer than
   * a later snapshot that already updated the same row. Only events, POST
   * responses, and optimistic edits stamp a row on the local mutation clock.
   */
  function upsert(value, { fromHost = false, fromSnapshot = false } = {}) {
    const record = normalizeAskRecord(value, { keepRunning: true });
    if (record === null) return null;
    if (!fromSnapshot) markMutated(record.id);
    const index = items.findIndex((item) => item.id === record.id);
    const previous = index < 0 ? null : items[index];
    if (previous !== null && previous.status === "running" && record.status !== "running") {
      lastSettled = settledSummary(record);
    }
    if (index < 0) items.push(record);
    else items[index] = record;
    sortItems();
    recount();
    emit();
    if (fromHost) persistStreaming();
    return record;
  }

  /**
   * Apply the record a POST returns without rolling back newer stream state.
   *
   * The ask/regenerate response is the host record at response time, while the
   * event channel may already have delivered deltas, a reset, or a settle. For a
   * running local row the longer text wins; a row that already settled is kept
   * unless `since` proves it belongs to the previous attempt (regenerate).
   */
  function applyHostRecord(value, { since = null } = {}) {
    const incoming = normalizeAskRecord(value, { keepRunning: true });
    if (incoming === null) return null;
    const local = find(incoming.id);
    if (local === null) return upsert(incoming, { fromHost: true });
    if (local.status !== "running") {
      // An ask response is only the initial state; a local settle is newer.
      if (since === null) return local;
      if (typeof local.finishedAt === "number" && local.finishedAt >= since) return local;
      return upsert(incoming, { fromHost: true });
    }
    return upsert(
      {
        ...incoming,
        answer: local.answer.length >= incoming.answer.length ? local.answer : incoming.answer,
        reasoning:
          local.reasoning.length >= incoming.reasoning.length
            ? local.reasoning
            : incoming.reasoning,
        usage: local.usage ?? incoming.usage,
        // The POST response is the attempt's initial state. If the event channel
        // already published a scheduled or started retry, that state is newer
        // and must not be erased by the response's `null` chain.
        retry: local.retry ?? incoming.retry,
        status: "running",
      },
      { fromHost: true },
    );
  }

  function appendStreamText(id, field, text) {
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) return;
    const current = items[index];
    if (current.status !== "running") return;
    const previous = typeof current[field] === "string" ? current[field] : "";
    items[index] = { ...current, [field]: previous + text };
    markMutated(id);
    persistStreaming();
    const at = now();
    if (at - lastDeltaEmit < ASK_DELTA_EMIT_MS) return;
    lastDeltaEmit = at;
    emit();
  }

  /** Reconcile a reconnection: cached running rows the host does not know are dead. */
  function applyHello(payload) {
    // A hello carries a fresh running-count snapshot even when no cached row
    // changes; an in-flight list response must recount instead of restoring
    // the counts it captured earlier.
    markClock();
    const runningIds = new Set(Array.isArray(payload?.runningIds) ? payload.runningIds : []);
    const settledById = new Map();
    for (const entry of Array.isArray(payload?.settled) ? payload.settled : []) {
      if (entry !== null && typeof entry === "object" && typeof entry.id === "string") {
        settledById.set(entry.id, entry);
      }
    }
    let changed = false;
    for (let index = 0; index < items.length; index += 1) {
      const record = items[index];
      if (record.status !== "running") continue;
      if (runningIds.has(record.id) || pending.has(record.id)) continue;
      const known = settledById.get(record.id);
      if (known !== undefined && known.status !== "running") {
        // The host settled this record before the hello frame reached us; keep
        // the received text and adopt the real status instead of guessing.
        const next = cancelledAskRetry({
          ...record,
          status: known.status,
          finishedAt: typeof known.finishedAt === "number" ? known.finishedAt : now(),
        });
        items[index] = next;
        markMutated(record.id);
        lastSettled = settledSummary(next);
        changed = true;
        continue;
      }
      const next = cancelledAskRetry({ ...record, status: "aborted", finishedAt: now() });
      items[index] = next;
      markMutated(record.id);
      lastSettled = settledSummary(next);
      changed = true;
    }
    setCountsFromHost(payload?.counts);
    for (const id of pending) {
      if (runningIds.has(id)) continue;
      const record = find(id);
      if (record?.status === "running") adjustCounts(null, record);
    }
    if (changed) persistNow();
    emit();
    publishActivity();
  }

  function handleEvent(payload) {
    if (payload === null || typeof payload !== "object" || disposed) return;
    if (payload.type === ASK_EVENTS.hello) {
      applyHello(payload);
      return;
    }
    if (payload.type === ASK_EVENTS.record && payload.record !== undefined) {
      upsert(payload.record, { fromHost: true });
      if (payload.record.status !== "running") persistNow();
      publishActivity();
      return;
    }
    if (payload.type === ASK_EVENTS.delta) {
      if (typeof payload.id === "string" && typeof payload.text === "string") {
        appendStreamText(payload.id, "answer", payload.text);
      }
      return;
    }
    if (payload.type === ASK_EVENTS.reasoning) {
      if (typeof payload.id === "string" && typeof payload.text === "string") {
        appendStreamText(payload.id, "reasoning", payload.text);
      }
      return;
    }
    if (payload.type === ASK_EVENTS.cleared) {
      markCleared();
      items.length = 0;
      counts.global = 0;
      counts.sessions.clear();
      lastSettled = null;
      cache.clear();
      emit();
      publishActivity();
    }
  }

  let events = null;
  try {
    events = openEvents(handleEvent);
  } catch (error) {
    console.error("[dsh-quick-switcher] side question event channel failed", error);
    events = null;
  }

  function failRecord(id, error) {
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) return;
    const previous = items[index];
    const next = cancelledAskRetry({
      ...previous,
      status: "error",
      error: messageOf(error) || translate("askFailed"),
      finishedAt: now(),
    });
    items[index] = next;
    markMutated(id);
    lastSettled = settledSummary(next);
    recount();
    persistNow();
    emit();
    publishActivity();
  }

  async function sendAsk(record, context) {
    try {
      const response = await request(ASK_PATH, postInit(bodyOf(record, context)));
      const payload = await payloadOf(response);
      if (payload?.record !== undefined) applyHostRecord(payload.record);
      persistNow();
    } catch (error) {
      failRecord(record.id, error);
    } finally {
      pending.delete(record.id);
      publishActivity();
    }
  }

  /**
   * Open one follow-up turn on the same record before the host confirms it.
   *
   * The previous turn moves into `history` exactly as the host will move it, so
   * the transcript shows the question the user just read while the new answer
   * streams into the top-level fields. The host response replaces both when it
   * arrives; a refusal leaves the new turn in the error state with the earlier
   * exchange still readable.
   */
  async function sendAppend(record, context) {
    try {
      const response = await request(ASK_APPEND_PATH, postInit(bodyOf(record, context)));
      const payload = await payloadOf(response);
      if (payload?.record !== undefined) applyHostRecord(payload.record);
      persistNow();
    } catch (error) {
      failRecord(record.id, error);
    } finally {
      pending.delete(record.id);
      publishActivity();
    }
  }

  function ask(sessionId, question, context) {
    if (typeof sessionId !== "string" || sessionId === "") return null;
    const text = String(question ?? "").trim();
    if (text === "") return null;
    if (!canAsk(sessionId)) return null;
    const record = createRecord(sessionId, text);
    items.unshift(record);
    markMutated(record.id);
    pending.add(record.id);
    recount();
    emit();
    persistNow();
    publishActivity();
    void sendAsk(record, context);
    return record;
  }

  /**
   * Append one question to an existing thread.
   *
   * The record keeps its identity and position in the list while its top-level
   * turn becomes the new one. A running turn is refused: the host allows one
   * task per record and the user must stop it first.
   */
  function append(sessionId, id, question, context) {
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) return null;
    const record = items[index];
    if (record.sessionId !== sessionId) return null;
    if (record.status === "running") return null;
    const text = String(question ?? "").trim();
    if (text === "") return null;
    if (!canAsk(sessionId)) return null;
    const next = {
      ...record,
      question: text,
      answer: "",
      reasoning: "",
      // A follow-up is a new request: the attachment switch and the model
      // choice are read now, exactly like a fresh ask or a regenerate.
      includeAttachments: includeAttachments() !== false,
      choice: captureChoice(),
      provider: "",
      model: "",
      effort: "",
      effortName: "",
      usage: null,
      status: "running",
      error: null,
      atSeq: null,
      startedAt: now(),
      finishedAt: null,
      history: [...(Array.isArray(record.history) ? record.history : []), askTurnOf(record)],
      // The previous turn carried its retry chain into history above; the new
      // question starts with a clean chain.
      retry: null,
    };
    items[index] = next;
    markMutated(id);
    sortItems();
    pending.add(id);
    recount();
    emit();
    persistNow();
    publishActivity();
    void sendAppend(next, context);
    return next;
  }

  function canAsk(sessionId) {
    if (typeof sessionId !== "string" || sessionId === "") return false;
    const values = readCaps();
    if (counts.global >= values.maxConcurrent) return false;
    return (counts.sessions.get(sessionId) ?? 0) < values.maxPerSession;
  }

  function runningCount(sessionId) {
    if (typeof sessionId !== "string" || sessionId === "") return 0;
    return counts.sessions.get(sessionId) ?? 0;
  }

  async function regenerate(sessionId, id, context) {
    const record = find(id);
    if (record === null || record.sessionId !== sessionId) return false;
    if (record.status === "running") return false;
    const since = now();
    // A refresh while this request is in flight would replay the old settled
    // turn over the reset the host is about to return.
    pending.add(id);
    try {
      const response = await request(
        ASK_REGENERATE_PATH,
        postInit(regenerateBody(record, context)),
      );
      const payload = await payloadOf(response);
      if (payload?.record !== undefined) applyHostRecord(payload.record, { since });
      persistNow();
      return true;
    } finally {
      pending.delete(id);
      publishActivity();
    }
  }

  /**
   * Reset the whole thread to its first question through the host.
   *
   * The client only names the record and supplies the current preferences; the
   * host owns the snapshot and the history reset, so a second window sees the
   * same result.
   */
  async function reset(sessionId, id, context) {
    const record = find(id);
    if (record === null || record.sessionId !== sessionId) return false;
    if (record.status === "running") return false;
    const since = now();
    pending.add(id);
    try {
      const response = await request(ASK_RESET_PATH, postInit(regenerateBody(record, context)));
      const payload = await payloadOf(response);
      if (payload?.record !== undefined) applyHostRecord(payload.record, { since });
      persistNow();
      return true;
    } finally {
      pending.delete(id);
      publishActivity();
    }
  }

  async function stop(sessionId, id) {
    const record = find(id);
    if (record === null || record.sessionId !== sessionId) return false;
    try {
      const response = await request(ASK_STOP_PATH, postInit({ id }));
      const payload = await payloadOf(response);
      if (payload?.record !== undefined) upsert(payload.record, { fromHost: true });
      persistNow();
      publishActivity();
      return true;
    } catch (error) {
      console.error("[dsh-quick-switcher] side question stop failed", error);
      return false;
    }
  }

  async function fork(sessionId, id) {
    const response = await request(FORK_PATH, postInit({ sessionId, recordId: id }));
    const payload = await payloadOf(response);
    if (typeof payload?.sessionId !== "string" || payload.sessionId === "") {
      throw new Error(`HTTP ${String(response.status)}`);
    }
    return payload.sessionId;
  }

  async function clearRecords() {
    const response = await request(ASK_CLEAR_PATH, postInit({}));
    await payloadOf(response);
    markCleared();
    items.length = 0;
    counts.global = 0;
    counts.sessions.clear();
    lastSettled = null;
    cache.clear();
    emit();
    publishActivity();
  }

  async function usage() {
    const response = await request(ASK_USAGE_PATH, postInit({ recordLimitBytes: readLimit() }));
    const payload = await payloadOf(response);
    if (
      Number.isFinite(payload?.bytes) &&
      payload.bytes >= 0 &&
      Number.isSafeInteger(payload?.count) &&
      payload.count >= 0
    ) {
      return { bytes: payload.bytes, count: payload.count };
    }
    return null;
  }

  async function doRefresh(scope) {
    const all = scope === ALL_SESSIONS;
    const generation = (refreshGeneration += 1);
    const mutationsAtStart = mutationClock;
    const response = await request(
      all
        ? ASK_RECORDS_PATH
        : `${ASK_RECORDS_PATH}?sessionId=${encodeURIComponent(scope)}`,
      { method: "GET" },
    );
    const payload = await payloadOf(response);
    if (disposed) return;
    // A clear after this request started can be newer than the snapshot (or
    // the snapshot may already be empty): applying either direction is unsafe,
    // so leave the cleared store alone and let the next refresh reconcile.
    if (clearedAt > mutationsAtStart) return;
    const records = Array.isArray(payload?.records) ? payload.records : [];
    const seen = new Set();
    // Index once for the whole batch. Looking each id up with find() and
    // re-sorting after every row turns one refresh into O(n^2) work; the map
    // keeps the merge linear apart from a single final sort when rows changed.
    const indexById = new Map();
    for (let index = 0; index < items.length; index += 1) {
      indexById.set(items[index].id, index);
    }
    let needsSort = false;
    let rowsChanged = false;
    const isLocallyNewer = (id) =>
      pending.has(id) || (mutatedAt.get(id) ?? 0) > mutationsAtStart;
    const isSupersededSnapshot = (id) => (snapshotSeq.get(id) ?? 0) > generation;
    for (const value of records) {
      const id = typeof value?.id === "string" ? value.id.trim() : "";
      if (id === "") continue;
      const localIndex = indexById.get(id);
      const local = localIndex === undefined ? null : items[localIndex];
      // A pending create, append, regenerate, or reset, or any local mutation
      // after this request was sent, is newer than the list snapshot: the host
      // list may still carry the state from before that change.
      if (isLocallyNewer(id)) {
        seen.add(id);
        continue;
      }
      // A later-started refresh already established this row; an older
      // response arriving afterwards must not replay its stale copy.
      if (isSupersededSnapshot(id)) {
        seen.add(id);
        continue;
      }
      // The list is written on the host's slower persistence clock, while the
      // event channel carries every delta. For a record that is still running
      // on both sides, the live local copy is newer; a list snapshot must not
      // roll it back by the last persistence window.
      if (value.status === "running" && local?.status === "running") {
        seen.add(id);
        snapshotSeq.set(id, generation);
        continue;
      }
      const record = normalizeAskRecord(value, { keepRunning: true });
      if (record === null) continue;
      const index = indexById.get(record.id);
      if (index === undefined) {
        items.push(record);
        indexById.set(record.id, items.length - 1);
        needsSort = true;
        rowsChanged = true;
      } else {
        const previous = items[index];
        if (previous.status === "running" && record.status !== "running") {
          lastSettled = settledSummary(record);
        }
        if (!sameStoredValue(previous, record)) {
          items[index] = record;
          needsSort = true;
          rowsChanged = true;
        }
      }
      seen.add(record.id);
      snapshotSeq.set(record.id, generation);
    }
    if (needsSort) sortItems();
    // Compact dropped rows once from the end instead of splicing inside the
    // loop; deleting a large settled list then stays linear too. Walking
    // backwards keeps the existing lastSettled order for aborted orphans.
    let writeIndex = items.length;
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const record = items[index];
      if (
        (!all && record.sessionId !== scope) ||
        seen.has(record.id) ||
        isLocallyNewer(record.id) ||
        isSupersededSnapshot(record.id)
      ) {
        writeIndex -= 1;
        items[writeIndex] = record;
        continue;
      }
      // This snapshot is the newest authority for the row and it confirms the
      // host does not own it: mark a live-looking orphan stopped, or forget a
      // settled record the host actually deleted.
      if (record.status === "running") {
        const next = cancelledAskRetry({ ...record, status: "aborted", finishedAt: now() });
        writeIndex -= 1;
        items[writeIndex] = next;
        lastSettled = settledSummary(next);
        snapshotSeq.set(record.id, generation);
        rowsChanged = true;
      } else {
        snapshotSeq.set(record.id, generation);
        rowsChanged = true;
      }
    }
    if (writeIndex > 0) items.splice(0, writeIndex);
    // The host counts include running jobs this page has not listed yet, so
    // they are the better quiet-state total. When local state changed after
    // this request started, or a mutation is still pending, the snapshot's
    // counts may be stale; derive the counts from the rows actually held.
    const hasNewerLocal = mutationClock > mutationsAtStart || pending.size > 0;
    if (generation > countsGeneration && !hasNewerLocal) {
      setCountsFromHost(payload?.counts);
      countsGeneration = generation;
      countsMutationClock = mutationClock;
    } else if (countsMutationClock !== mutationClock || pending.size > 0) {
      recount();
    }
    if (rowsChanged) persistNow();
    emit();
    publishActivity();
  }

  /** Drop per-row refresh bookkeeping once no in-flight response can need it. */
  function pruneRefreshState() {
    if (refreshing.size > 0) return;
    for (const id of snapshotSeq.keys()) {
      if (find(id) === null) snapshotSeq.delete(id);
    }
    for (const id of mutatedAt.keys()) {
      if (find(id) === null) mutatedAt.delete(id);
    }
  }

  function refreshScope(scope) {
    const running = refreshing.get(scope);
    if (running !== undefined) return running;
    const task = doRefresh(scope)
      .catch((error) => {
        console.error("[dsh-quick-switcher] side question refresh failed", error);
      })
      .finally(() => {
        refreshing.delete(scope);
        lastRefresh.set(scope, now());
        pruneRefreshState();
      });
    refreshing.set(scope, task);
    return task;
  }

  async function refresh(sessionId) {
    if (typeof sessionId !== "string" || sessionId === "") return;
    return refreshScope(sessionId);
  }

  function refreshAll() {
    return refreshScope(ALL_SESSIONS);
  }

  function ensureSession(sessionId) {
    if (typeof sessionId !== "string" || sessionId === "") return;
    const at = lastRefresh.get(sessionId) ?? -Infinity;
    if (now() - at < ASK_SESSION_REFRESH_MS) return;
    void refresh(sessionId);
  }

  function ensureAll() {
    const at = lastRefresh.get(ALL_SESSIONS) ?? -Infinity;
    if (now() - at < ASK_SESSION_REFRESH_MS) return;
    void refreshAll();
  }

  function dispose() {
    if (disposed) return;
    persistNow();
    disposed = true;
    removePageListeners();
    try {
      events?.close();
    } catch {
      // A closed channel is already released.
    }
    events = null;
    items.length = 0;
    listeners.clear();
  }

  return {
    ask,
    append,
    canAsk,
    caps: () => readCaps(),
    clearRecords,
    counts: () => ({
      global: counts.global,
      sessions: Object.fromEntries(counts.sessions),
    }),
    dispose,
    ensureAll,
    ensureSession,
    entriesOf,
    find,
    fork,
    records: () => items.slice(),
    refresh,
    refreshAll,
    regenerate,
    reset,
    runningCount,
    stop,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    usage,
  };
}
