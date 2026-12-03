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
 * Turn one persisted value into a record the store can use, or null.
 *
 * A record that lost its identity, its session, its question, a known status, or
 * its question time cannot be rendered or asked again, so it is dropped rather
 * than repaired into a misleading row. Everything else is repaired field by
 * field.
 *
 * `keepRunning` decides what a stored `running` record means. The client cache
 * keeps it, because a host task may still be generating after the page reloads.
 * The legacy browser document and the host's startup scan do not, because
 * neither can have a live request behind it.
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
    status,
    error: typeof value.error === "string" ? value.error : null,
    atSeq:
      typeof value.atSeq === "number" && Number.isInteger(value.atSeq) && value.atSeq >= 0
        ? value.atSeq
        : null,
    startedAt,
    finishedAt,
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

/** Drop the oldest settled records until the document fits the chosen cap. */
export function trimAskRecordsToLimit(records, limit) {
  const list = Array.isArray(records) ? records.slice() : [];
  if (!Number.isFinite(limit) || limit <= 0) return list;
  while (list.length > 0 && weighAskRecords(list).bytes > limit) {
    let dropIndex = -1;
    for (let index = list.length - 1; index >= 0; index -= 1) {
      if (list[index].status !== "running") {
        dropIndex = index;
        break;
      }
    }
    if (dropIndex < 0) break;
    list.splice(dropIndex, 1);
  }
  return list;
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
