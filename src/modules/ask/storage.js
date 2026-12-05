/* Browser-local persistence for the side-question cache.
 *
 * The host owns the records, so this module keeps one document:
 * `dsh-quick-switcher.ask-cache.v2` mirrors the host list for the first paint
 * and for reads while a request is in flight, and it keeps a `running` record
 * running because the host task may still be alive.
 */

export {
  ASK_MAX_CONCURRENT_DEFAULT,
  ASK_MAX_CONCURRENT_LIMIT,
  ASK_MAX_PER_SESSION_DEFAULT,
  ASK_MAX_PER_SESSION_LIMIT,
  ASK_RECORD_LIMIT_DEFAULT_BYTES,
  ASK_RECORD_LIMIT_MAX_BYTES,
  askRecordLimitBytesOfMegabytes,
  formatAskRecordSize,
  normalizeAskRecord,
  parseAskRecords,
  projectAskRecordCount,
  readAskConcurrency,
  readAskRecordLimit,
  referenceAskRecordWeigh,
  serializeAskRecords,
  trimAskRecordsToLimit,
  weighAskRecords,
} from "./record.js";

import { parseAskRecords, serializeAskRecords } from "./record.js";

/** Versioned key for the client cache. */
export const ASK_CACHE_STORAGE_KEY = "dsh-quick-switcher.ask-cache.v2";

/** localStorage without trusting the host: some shells deny or hide it. */
function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Drop the oldest settled record for one quota retry; null when none is left. */
function dropOldestAskRecord(records) {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    if (records[index].status === "running") continue;
    const next = records.slice();
    next.splice(index, 1);
    return next;
  }
  return null;
}

/**
 * Build one storage facade over a storage-like object.
 *
 * `load` never throws: a denied, empty, or corrupt document reads as no records,
 * because the panel must keep working on a profile whose storage was cleared or
 * edited by hand. `save` retries after dropping the oldest settled record when
 * the browser refuses the write, so a nearly full quota costs the oldest history
 * instead of the newest question.
 */
function createFacade({ key, storage }) {
  const target = resolveStorage(storage);
  let hasWarned = false;

  function read() {
    try {
      return target?.getItem?.(key) ?? null;
    } catch {
      return null;
    }
  }

  function save(records) {
    let attempt = Array.isArray(records) ? records.slice() : [];
    if (target === null || typeof target.setItem !== "function") {
      return { ok: false, records: attempt, text: serializeAskRecords(attempt) };
    }
    for (;;) {
      const text = serializeAskRecords(attempt);
      try {
        target.setItem(key, text);
        return { ok: true, records: attempt, text };
      } catch (error) {
        const smaller = dropOldestAskRecord(attempt);
        if (smaller === null) {
          if (!hasWarned) {
            hasWarned = true;
            console.error(
              "[dsh-quick-switcher] side question records could not be saved",
              error,
            );
          }
          return { ok: false, records: attempt, text };
        }
        attempt = smaller;
      }
    }
  }

  return {
    key,
    load() {
      return parseAskRecords(read(), { keepRunning: true });
    },
    save,
    clear() {
      try {
        target?.removeItem?.(key);
      } catch {
        // Only the persisted copy survives a denied storage; nothing to do.
      }
    },
  };
}

/** The client cache: keeps a running record running until the host says otherwise. */
export function createAskCacheStorage({ storage } = {}) {
  return createFacade({ key: ASK_CACHE_STORAGE_KEY, storage });
}
