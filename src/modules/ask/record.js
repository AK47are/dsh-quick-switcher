/* The side-question record shape shared by the client cache and the host store. */

import { LOWEST_EFFORT } from "./models.js";

/**
 * Largest byte cap the setting accepts.
 *
 * The cap bounds a pathologically long history; ten megabytes stays far above
 * any realistic side-question record set while keeping a typo from turning into
 * an unbounded document.
 */
export const ASK_RECORD_LIMIT_MAX_BYTES = 10 * 1024 * 1024;

/** The cap a fresh profile starts with. */
export const ASK_RECORD_LIMIT_DEFAULT_BYTES = 1024 * 1024;

/** Statuses a stored record may carry; anything else is treated as corrupt. */
export const ASK_STATUS_VALUES = new Set(["running", "done", "aborted", "error"]);

/** Retry states a stored retry may carry; anything else is treated as corrupt. */
export const ASK_RETRY_STATES = new Set(["scheduled", "started", "cancelled"]);

/**
 * Longest failure message kept inside a retry record.
 *
 * A provider can answer with an entire response body in the failure message.
 * The retry row only needs a readable reason, and a bound keeps one failure
 * from dominating the record file and the byte cap.
 */
export const ASK_RETRY_MESSAGE_MAX_CHARS = 2000;

/** How many side questions may run at once, globally and per session. */
export const ASK_MAX_CONCURRENT_DEFAULT = 10;
export const ASK_MAX_CONCURRENT_LIMIT = 50;
export const ASK_MAX_PER_SESSION_DEFAULT = 3;
export const ASK_MAX_PER_SESSION_LIMIT = 20;

/**
 * Read one concurrency limit.
 *
 * A malformed or out-of-range value falls back to the default, and the upper
 * bound keeps a hand-edited setting from promising more parallel model calls
 * than the host will ever start.
 */
export function readAskConcurrency(value, fallback, max) {
  if (!Number.isSafeInteger(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Read the chosen byte cap.
 *
 * The setting is a free size in megabytes; zero, a blank field, or a hand-edited
 * value all fall back to the default budget instead of turning the cap off.
 */
export function readAskRecordLimit(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return ASK_RECORD_LIMIT_DEFAULT_BYTES;
  }
  return Math.min(Math.floor(value), ASK_RECORD_LIMIT_MAX_BYTES);
}

/** Convert the megabytes typed into the settings input to stored bytes. */
export function askRecordLimitBytesOfMegabytes(value) {
  const megabytes = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(megabytes) || megabytes <= 0) {
    return ASK_RECORD_LIMIT_DEFAULT_BYTES;
  }
  return Math.min(Math.round(megabytes * 1024 * 1024), ASK_RECORD_LIMIT_MAX_BYTES);
}

/**
 * Normalize the pinned model choice.
 *
 * A provider without a model is not a choice: the record then follows the
 * session, so both strings are cleared together while the effort keeps its
 * value.
 */
export function normalizeAskChoice(value) {
  if (!isPlainObject(value)) return { provider: "", model: "", effort: LOWEST_EFFORT };
  const provider = typeof value.provider === "string" ? value.provider : "";
  const model = typeof value.model === "string" ? value.model : "";
  const effort =
    typeof value.effort === "string" && value.effort !== "" ? value.effort : LOWEST_EFFORT;
  if (provider === "" || model === "") return { provider: "", model: "", effort };
  return { provider, model, effort };
}

/**
 * Turn one persisted retry into the shape the host and the detail use, or null.
 *
 * A retry is one provider-policy decision: which attempt it is, the policy that
 * admitted it, the wait it scheduled, the failure that triggered it, and where
 * it stands. A malformed retry drops only itself; the record and its answer
 * stay usable, because the retry row is diagnostic, not the answer.
 */
export function normalizeAskRetry(value) {
  if (!isPlainObject(value)) return null;
  const retry = value.retry;
  if (!Number.isSafeInteger(retry) || retry < 1) return null;
  const mode = value.mode === "normal" || value.mode === "always" ? value.mode : null;
  if (mode === null) return null;
  const maxRetries = mode === "normal" ? value.maxRetries : null;
  if (mode === "normal" && (!Number.isSafeInteger(maxRetries) || maxRetries < 0)) return null;
  const delayMs = value.delayMs;
  if (!Number.isFinite(delayMs) || delayMs < 0) return null;
  if (!ASK_RETRY_STATES.has(value.state)) return null;
  const failure = isPlainObject(value.failure) ? value.failure : {};
  const code = typeof failure.code === "string" ? failure.code : "";
  const rawMessage = typeof failure.message === "string" ? failure.message : "";
  const message =
    rawMessage.length > ASK_RETRY_MESSAGE_MAX_CHARS
      ? `${rawMessage.slice(0, ASK_RETRY_MESSAGE_MAX_CHARS)}…`
      : rawMessage;
  const scheduledAt =
    typeof value.scheduledAt === "number" &&
    Number.isFinite(value.scheduledAt) &&
    value.scheduledAt >= 0
      ? value.scheduledAt
      : 0;
  return {
    retry,
    mode,
    maxRetries,
    delayMs,
    failure: { code, message },
    state: value.state,
    scheduledAt,
  };
}

/**
 * A retry that can no longer start.
 *
 * A scheduled retry only starts while its record is running. Once the record
 * settles, stops, or is restored after a host restart, the wait is gone, and
 * the row must say so instead of counting down forever. The function returns
 * the same object when nothing changes so callers can skip a write.
 */
export function cancelledAskRetry(record) {
  if (record?.retry?.state !== "scheduled") return record;
  return { ...record, retry: { ...record.retry, state: "cancelled" } };
}

/** Read a retry with the state its owning record can still support. */
function retryForStatus(retry, status) {
  if (retry === null || status === "running" || retry.state !== "scheduled") return retry;
  return { ...retry, state: "cancelled" };
}

/**
 * Turn one persisted history entry into a settled turn, or null.
 *
 * A turn is one question and the answer it received. Only the fields the
 * transcript, the fork text, and the counters need are kept: the request
 * preferences of an older attempt are not replayed, so they would be dead
 * weight in every record file. A `running` history turn cannot be live (the
 * host only moves a settled turn into history), so it is read as aborted.
 */
export function normalizeAskTurn(value) {
  if (!isPlainObject(value)) return null;
  const question = typeof value.question === "string" ? value.question.trim() : "";
  if (question === "") return null;
  if (!ASK_STATUS_VALUES.has(value.status)) return null;
  const startedAt =
    typeof value.startedAt === "number" && Number.isFinite(value.startedAt) && value.startedAt >= 0
      ? value.startedAt
      : 0;
  const status = value.status === "running" ? "aborted" : value.status;
  return {
    question,
    answer: typeof value.answer === "string" ? value.answer : "",
    reasoning: typeof value.reasoning === "string" ? value.reasoning : "",
    provider: typeof value.provider === "string" ? value.provider : "",
    model: typeof value.model === "string" ? value.model : "",
    effort: typeof value.effort === "string" ? value.effort : "",
    effortName: typeof value.effortName === "string" ? value.effortName : "",
    usage: isPlainObject(value.usage) ? value.usage : null,
    retry: retryForStatus(normalizeAskRetry(value.retry), status),
    status,
    error: typeof value.error === "string" ? value.error : null,
    atSeq:
      typeof value.atSeq === "number" && Number.isInteger(value.atSeq) && value.atSeq >= 0
        ? value.atSeq
        : null,
    startedAt,
    finishedAt:
      typeof value.finishedAt === "number" &&
      Number.isFinite(value.finishedAt) &&
      value.finishedAt >= 0
        ? value.finishedAt
        : null,
  };
}

/** Snapshot the record's current turn before a new question replaces it. */
export function askTurnOf(record) {
  return {
    question: record.question,
    answer: typeof record.answer === "string" ? record.answer : "",
    reasoning: typeof record.reasoning === "string" ? record.reasoning : "",
    provider: typeof record.provider === "string" ? record.provider : "",
    model: typeof record.model === "string" ? record.model : "",
    effort: typeof record.effort === "string" ? record.effort : "",
    effortName: typeof record.effortName === "string" ? record.effortName : "",
    usage: isPlainObject(record.usage) ? record.usage : null,
    // The retry chain belongs to the turn it recovered, so a follow-up moves it
    // into the transcript with the answer instead of leaving it on the new turn.
    retry: normalizeAskRetry(record.retry),
    status: record.status,
    error: typeof record.error === "string" ? record.error : null,
    atSeq:
      typeof record.atSeq === "number" && Number.isInteger(record.atSeq) && record.atSeq >= 0
        ? record.atSeq
        : null,
    startedAt: record.startedAt,
    finishedAt:
      typeof record.finishedAt === "number" && Number.isFinite(record.finishedAt)
        ? record.finishedAt
        : null,
  };
}

/**
 * The title a thread shows in the list: its first question.
 *
 * Appending keeps the newest question at the top of the record because the
 * streaming code folds the live turn there. The row is the conversation, not
 * the latest question, so the first settled or current turn names it.
 */
export function askRecordTitle(record) {
  if (!isPlainObject(record)) return "";
  const first = Array.isArray(record.history) ? record.history[0] : null;
  if (isPlainObject(first) && typeof first.question === "string" && first.question !== "") {
    return first.question;
  }
  return typeof record.question === "string" ? record.question : "";
}

/**
 * The sequence a fork should branch from: the first question's prefix.
 *
 * A single-turn record stores it at the top. Once the thread has history, the
 * first turn owns the branch point and a later turn's `atSeq` must not win.
 */
export function askRecordAtSeq(record) {
  if (!isPlainObject(record)) return null;
  if (Array.isArray(record.history) && record.history.length > 0) {
    const first = record.history[0];
    return isPlainObject(first) &&
      typeof first.atSeq === "number" &&
      Number.isInteger(first.atSeq) &&
      first.atSeq >= 0
      ? first.atSeq
      : null;
  }
  return typeof record.atSeq === "number" && Number.isInteger(record.atSeq) && record.atSeq >= 0
    ? record.atSeq
    : null;
}

/**
 * Turn one persisted value into a record the store can use, or null.
 *
 * A record that lost its identity, its session, its question, a known status, or
 * its question time cannot be rendered or asked again, so it is dropped rather
 * than repaired into a misleading row. Everything else is repaired field by
 * field.
 *
 * `keepRunning` decides what a stored `running` record means. The client cache
 * keeps it, because a host task may still be generating after the page reloads.
 * The host's startup scan keeps the status while reading, then marks each
 * running record aborted because no request can still be live after a restart.
 */
export function normalizeAskRecord(value, { keepRunning = false } = {}) {
  if (!isPlainObject(value)) return null;
  const id = typeof value.id === "string" ? value.id.trim() : "";
  const sessionId = typeof value.sessionId === "string" ? value.sessionId.trim() : "";
  const question = typeof value.question === "string" ? value.question.trim() : "";
  if (id === "" || sessionId === "" || question === "") return null;
  if (!ASK_STATUS_VALUES.has(value.status)) return null;
  const startedAt =
    typeof value.startedAt === "number" && Number.isFinite(value.startedAt) && value.startedAt >= 0
      ? value.startedAt
      : null;
  if (startedAt === null) return null;
  const status = value.status === "running" && keepRunning !== true ? "aborted" : value.status;
  const finishedAt =
    typeof value.finishedAt === "number" &&
    Number.isFinite(value.finishedAt) &&
    value.finishedAt >= 0
      ? value.finishedAt
      : null;
  const history = [];
  if (Array.isArray(value.history)) {
    for (const entry of value.history) {
      const turn = normalizeAskTurn(entry);
      if (turn !== null) history.push(turn);
    }
  }
  return {
    version: 1,
    id,
    sessionId,
    question,
    answer: typeof value.answer === "string" ? value.answer : "",
    reasoning: typeof value.reasoning === "string" ? value.reasoning : "",
    includeAttachments:
      typeof value.includeAttachments === "boolean" ? value.includeAttachments : true,
    choice: normalizeAskChoice(value.choice),
    provider: typeof value.provider === "string" ? value.provider : "",
    model: typeof value.model === "string" ? value.model : "",
    effort: typeof value.effort === "string" ? value.effort : "",
    effortName: typeof value.effortName === "string" ? value.effortName : "",
    usage: isPlainObject(value.usage) ? value.usage : null,
    retry: retryForStatus(normalizeAskRetry(value.retry), status),
    status,
    error: typeof value.error === "string" ? value.error : null,
    atSeq:
      typeof value.atSeq === "number" && Number.isInteger(value.atSeq) && value.atSeq >= 0
        ? value.atSeq
        : null,
    startedAt,
    finishedAt,
    history,
  };
}

/**
 * The fields of one settled turn written to storage.
 *
 * Kept explicit for the same reason as the record: a later in-memory field
 * must not start leaking into the document just because it exists.
 */
export function persistedAskTurn(turn) {
  return {
    question: turn.question,
    answer: typeof turn.answer === "string" ? turn.answer : "",
    reasoning: typeof turn.reasoning === "string" ? turn.reasoning : "",
    provider: typeof turn.provider === "string" ? turn.provider : "",
    model: typeof turn.model === "string" ? turn.model : "",
    effort: typeof turn.effort === "string" ? turn.effort : "",
    effortName: typeof turn.effortName === "string" ? turn.effortName : "",
    usage: isPlainObject(turn.usage) ? turn.usage : null,
    retry: normalizeAskRetry(turn.retry),
    status: turn.status,
    error: typeof turn.error === "string" ? turn.error : null,
    atSeq:
      typeof turn.atSeq === "number" && Number.isInteger(turn.atSeq) && turn.atSeq >= 0
        ? turn.atSeq
        : null,
    startedAt: turn.startedAt,
    finishedAt:
      typeof turn.finishedAt === "number" && Number.isFinite(turn.finishedAt)
        ? turn.finishedAt
        : null,
  };
}

/**
 * The fields written to storage.
 *
 * Built explicitly instead of spreading the record: the pending-interaction
 * background is request-time input, not record state, and a future in-memory
 * field must not start leaking into the document just because it exists.
 */
export function persistedAskRecord(record) {
  return {
    version: 1,
    id: record.id,
    sessionId: record.sessionId,
    question: record.question,
    answer: typeof record.answer === "string" ? record.answer : "",
    reasoning: typeof record.reasoning === "string" ? record.reasoning : "",
    includeAttachments: record.includeAttachments !== false,
    choice: normalizeAskChoice(record.choice),
    provider: typeof record.provider === "string" ? record.provider : "",
    model: typeof record.model === "string" ? record.model : "",
    effort: typeof record.effort === "string" ? record.effort : "",
    effortName: typeof record.effortName === "string" ? record.effortName : "",
    usage: isPlainObject(record.usage) ? record.usage : null,
    retry: normalizeAskRetry(record.retry),
    status: record.status,
    error: typeof record.error === "string" ? record.error : null,
    atSeq:
      typeof record.atSeq === "number" && Number.isInteger(record.atSeq) && record.atSeq >= 0
        ? record.atSeq
        : null,
    startedAt: record.startedAt,
    finishedAt:
      typeof record.finishedAt === "number" && Number.isFinite(record.finishedAt)
        ? record.finishedAt
        : null,
    history: Array.isArray(record.history)
      ? record.history.map(persistedAskTurn)
      : [],
  };
}

/** Serialize records exactly as they are written; the measure uses this too. */
export function serializeAskRecords(records) {
  const list = Array.isArray(records) ? records : [];
  return JSON.stringify(list.map(persistedAskRecord));
}

/** Parse one stored document into records, newest first, dropping bad entries. */
export function parseAskRecords(raw, options) {
  if (typeof raw !== "string" || raw === "") return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const records = [];
  for (const value of parsed) {
    const record = normalizeAskRecord(value, options);
    if (record !== null) records.push(record);
  }
  records.sort((left, right) => right.startedAt - left.startedAt);
  const seen = new Set();
  const unique = [];
  for (const record of records) {
    if (seen.has(record.id)) continue;
    seen.add(record.id);
    unique.push(record);
  }
  return unique;
}

/**
 * Weigh the document the way localStorage accounts for it.
 *
 * Browsers count UTF-16 code units, so two bytes per JavaScript string unit is
 * the number that matters for the client cache. The host has its own byte
 * accounting based on the file contents.
 */
export function weighAskRecords(records) {
  const list = Array.isArray(records) ? records : [];
  const text = serializeAskRecords(list);
  return { count: list.length, text, units: text.length, bytes: text.length * 2 };
}

/**
 * Drop the oldest settled records until the document fits the chosen cap.
 *
 * Each record is serialized once. Re-weighing the whole list and splicing the
 * array after every dropped row grows quadratically when a large host list
 * exceeds the smaller browser cache budget. The result is the same document
 * as measuring `serializeAskRecords` directly: brackets, commas, and two bytes
 * per UTF-16 code unit.
 */
export function trimAskRecordsToLimit(records, limit) {
  const list = Array.isArray(records) ? records.slice() : [];
  if (!Number.isFinite(limit) || limit <= 0) return list;
  const parts = new Array(list.length);
  let sum = 0;
  for (let index = 0; index < list.length; index += 1) {
    const length = JSON.stringify(persistedAskRecord(list[index])).length;
    parts[index] = length;
    sum += length;
  }
  const settledFromOldest = [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (list[index].status !== "running") settledFromOldest.push(index);
  }
  let count = list.length;
  let dropCursor = 0;
  while (
    count > 0 &&
    dropCursor < settledFromOldest.length &&
    (2 + sum + Math.max(0, count - 1)) * 2 > limit
  ) {
    const dropIndex = settledFromOldest[dropCursor];
    dropCursor += 1;
    sum -= parts[dropIndex];
    parts[dropIndex] = -1;
    count -= 1;
  }
  if (count === list.length) return list;
  return list.filter((_record, index) => parts[index] !== -1);
}

/** How many records the cap holds at the current average length, or null. */
export function projectAskRecordCount(weigh, limit) {
  if (!isPlainObject(weigh)) return null;
  if (!Number.isFinite(limit) || limit <= 0) return null;
  if (!Number.isFinite(weigh.bytes) || weigh.bytes <= 0) return null;
  if (!Number.isFinite(weigh.count) || weigh.count <= 0) return null;
  return Math.floor((limit * weigh.count) / weigh.bytes);
}

/** Human-readable size for the settings readout; units match the cap labels. */
export function formatAskRecordSize(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  const kilobytes = bytes / 1024;
  if (kilobytes < 10) return `${Number(kilobytes.toFixed(1))} KB`;
  if (kilobytes < 1024) return `${Math.round(kilobytes)} KB`;
  const megabytes = kilobytes / 1024;
  return `${Number.isInteger(megabytes) ? String(megabytes) : megabytes.toFixed(1)} MB`;
}

/**
 * One reference exchange used while the profile holds no records.
 *
 * The settings readout translates a cap into a record count, and a fresh profile
 * has no measured average. This record mirrors the fixture the storage tests
 * measure: a medium answer and a medium thinking block.
 */
const REFERENCE_RECORD = Object.freeze({
  id: "ask-reference",
  sessionId: "reference",
  question: "这个改动会影响哪些会话？",
  answer: "答".repeat(900),
  reasoning: "思".repeat(600),
  includeAttachments: true,
  choice: Object.freeze({ provider: "deepseek", model: "deepseek-chat", effort: "lowest" }),
  provider: "deepseek",
  model: "deepseek-chat",
  effort: "low",
  effortName: "Low",
  usage: Object.freeze({ inputTokens: 1200, outputTokens: 600 }),
  status: "done",
  error: null,
  atSeq: 12,
  startedAt: 1,
  finishedAt: 2,
});

let referenceWeigh = null;

/** Weigh the reference record once; the settings readout reuses it. */
export function referenceAskRecordWeigh() {
  if (referenceWeigh === null) {
    referenceWeigh = weighAskRecords([normalizeAskRecord(REFERENCE_RECORD)]);
  }
  return referenceWeigh;
}
