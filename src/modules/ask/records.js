/* Host-owned side-question records: one JSON file per record. */

import { randomUUID } from "node:crypto";
import { access, mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  ASK_RECORD_LIMIT_DEFAULT_BYTES,
  ASK_STATUS_VALUES,
  cancelledAskRetry,
  normalizeAskRecord,
  readAskRecordLimit,
} from "./record.js";

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;
const RECORD_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;

/**
 * Resolve the directory that holds the host records.
 *
 * DSH exposes the home through a root-level `dshHomePath` service; profile boot
 * also provides `profileContext.home`. The environment and the platform home are
 * last resorts for a host that runs without either service.
 */
export function resolveAskRecordsDir(get) {
  const lookup = (name) => {
    if (typeof get !== "function") return undefined;
    try {
      return get(name);
    } catch {
      return undefined;
    }
  };
  try {
    const joinHome = lookup("dshHomePath");
    if (typeof joinHome === "function") {
      const joined = joinHome("plugin-data", "dsh-quick-switcher", "ask-records");
      if (typeof joined === "string" && joined !== "") return joined;
    }
  } catch {
    // Fall through to the next source.
  }
  const profile = lookup("profileContext");
  if (typeof profile?.home === "string" && profile.home !== "") {
    return join(profile.home, "plugin-data", "dsh-quick-switcher", "ask-records");
  }
  const env = process.env.DSH_HOME?.trim();
  if (env !== undefined && env !== "") {
    return join(env, "plugin-data", "dsh-quick-switcher", "ask-records");
  }
  return join(homedir(), ".dsh", "plugin-data", "dsh-quick-switcher", "ask-records");
}

/** Whether a record id can name a file without escaping the records directory. */
export function isAskRecordId(value) {
  return typeof value === "string" && RECORD_ID.test(value);
}

/** New host record ids are UUID-shaped and never reused across browsers. */
export function newAskRecordId() {
  return `ask-${randomUUID()}`;
}

function recordFileName(id) {
  return `${id}.json`;
}

/** Replace one file atomically; a reader never sees half a JSON document. */
async function writeAtomic(target, text) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  await writeFile(temporary, text, { mode: FILE_MODE });
  try {
    await rename(temporary, target);
    return;
  } catch (error) {
    // Windows can refuse a replace while the target is open elsewhere; fall
    // back to a backup swap so a crash between the two renames still leaves a
    // complete document behind.
    if (error?.code !== "EEXIST" && error?.code !== "EPERM") {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  }
  const backup = `${target}.bak`;
  // A leftover backup can only come from an interrupted replace; the target is
  // still the last complete document, so it is safe to drop the stale copy.
  await unlink(backup).catch(() => {});
  try {
    await rename(target, backup);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  }
  try {
    await rename(temporary, target);
  } catch (error) {
    await rename(backup, target).catch(() => {});
    await unlink(temporary).catch(() => {});
    throw error;
  }
  await unlink(backup).catch(() => {});
}

/** Drop half-written temp files and put an interrupted backup back in place. */
async function recoverInterruptedWrites(dir, log) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name.endsWith(".tmp")) {
      await unlink(join(dir, entry.name)).catch(() => {});
      continue;
    }
    if (!entry.name.endsWith(".json.bak")) continue;
    const target = join(dir, entry.name.slice(0, -".bak".length));
    try {
      await access(target);
      await unlink(join(dir, entry.name)).catch(() => {});
    } catch {
      await rename(join(dir, entry.name), target).catch((error) => {
        log.warn?.(`[dsh-quick-switcher:ask] could not recover ${entry.name}`, error);
      });
    }
  }
}

/**
 * The host record store.
 *
 * The whole list is kept in memory because the cap keeps it small; the files are
 * the durable copy and the source of truth. `ready` resolves after the startup
 * scan has normalized interrupted tasks and rebuilt the byte index.
 */
export function createAskRecords({ get, directory, log = console } = {}) {
  const dir = directory ?? resolveAskRecordsDir(get);
  /** @type {Map<string, object>} */
  const records = new Map();
  /** @type {Map<string, { sessionId: string, status: string, bytes: number, startedAt: number }>} */
  const index = new Map();
  let totalBytes = 0;
  let disposed = false;

  async function ensureDir() {
    await mkdir(dir, { recursive: true, mode: DIRECTORY_MODE });
  }

  function bytesOf(record) {
    return Buffer.byteLength(JSON.stringify(record), "utf8");
  }

  function remember(record, previousBytes) {
    const bytes = bytesOf(record);
    if (previousBytes !== undefined) totalBytes -= previousBytes;
    records.set(record.id, record);
    index.set(record.id, {
      sessionId: record.sessionId,
      status: record.status,
      bytes,
      startedAt: record.startedAt,
    });
    totalBytes += bytes;
    return bytes;
  }

  function forget(id) {
    const entry = index.get(id);
    if (entry !== undefined) totalBytes -= entry.bytes;
    index.delete(id);
    records.delete(id);
  }

  async function writeRecordFile(record) {
    await ensureDir();
    await writeAtomic(join(dir, recordFileName(record.id)), JSON.stringify(record));
  }

  /** Scan the directory, drop corrupt files from memory, and mark dead tasks. */
  async function load() {
    try {
      await ensureDir();
      await recoverInterruptedWrites(dir, log);
      const entries = await readdir(dir, { withFileTypes: true });
      let interrupted = 0;
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        const id = entry.name.slice(0, -".json".length);
        if (!isAskRecordId(id)) continue;
        let value;
        try {
          value = JSON.parse(await readFile(join(dir, entry.name), "utf8"));
        } catch (error) {
          log.warn?.(`[dsh-quick-switcher:ask] ignoring unreadable record ${entry.name}`, error);
          continue;
        }
        const record = normalizeAskRecord(value, { keepRunning: true });
        if (record === null || record.id !== id) {
          log.warn?.(`[dsh-quick-switcher:ask] ignoring corrupt record ${entry.name}`);
          continue;
        }
        if (record.status === "running") {
          interrupted += 1;
          record.status = "aborted";
          record.finishedAt = Date.now();
          // The process that scheduled the retry is gone, so a wait that never
          // started must not keep counting down in the detail. `normalizeAskRecord`
          // already cancels a scheduled retry on a non-running status, but the
          // startup path marks the record itself after normalization.
          record.retry = cancelledAskRetry(record).retry;
          try {
            await writeRecordFile(record);
          } catch (error) {
            log.warn?.(`[dsh-quick-switcher:ask] could not rewrite record ${id}`, error);
          }
        }
        remember(record);
      }
      if (interrupted > 0) {
        log.info?.(
          `[dsh-quick-switcher:ask] marked ${String(interrupted)} interrupted side question(s) as stopped`,
        );
      }
    } catch (error) {
      log.error?.("[dsh-quick-switcher:ask] could not scan side-question records", error);
    }
  }

  const ready = load();

  /** Wait for the startup scan before any route reads the store. */
  async function whenReady() {
    await ready;
  }

  function list(sessionId) {
    const out = [];
    for (const record of records.values()) {
      if (sessionId === undefined || record.sessionId === sessionId) out.push(record);
    }
    out.sort((left, right) => right.startedAt - left.startedAt);
    return out;
  }

  function getRecord(id) {
    return typeof id === "string" ? (records.get(id) ?? null) : null;
  }

  function has(id) {
    return typeof id === "string" && records.has(id);
  }

  function usage() {
    return { bytes: totalBytes, count: records.size };
  }

  /** Persist one record and keep the byte index in step. */
  async function put(record) {
    if (disposed) return null;
    if (!isAskRecordId(record.id)) throw new Error("invalid side-question record id");
    // The file shape is versioned in place; a future reader can branch on it
    // without guessing from the directory name.
    const stored = { ...record, version: 1 };
    const previous = index.get(stored.id)?.bytes;
    await writeRecordFile(stored);
    remember(stored, previous);
    return stored;
  }

  /** Remove every settled record that the byte cap excludes. */
  async function trim(limit) {
    const cap = readAskRecordLimit(limit ?? ASK_RECORD_LIMIT_DEFAULT_BYTES);
    if (!Number.isFinite(cap) || cap <= 0) return;
    const ordered = [...records.values()].sort((left, right) => left.startedAt - right.startedAt);
    for (const record of ordered) {
      if (totalBytes <= cap) break;
      if (record.status === "running") continue;
      await remove(record.id);
    }
  }

  async function remove(id) {
    if (!index.has(id)) return false;
    forget(id);
    try {
      await unlink(join(dir, recordFileName(id)));
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    return true;
  }

  async function removeMany(ids) {
    for (const id of ids) await remove(id);
  }

  async function clear() {
    const ids = [...records.keys()];
    records.clear();
    index.clear();
    totalBytes = 0;
    await ensureDir();
    for (const id of ids) {
      try {
        await unlink(join(dir, recordFileName(id)));
      } catch (error) {
        if (error?.code !== "ENOENT") log.warn?.(`[...] could not remove ${id}`, error);
      }
    }
    return ids.length;
  }

  function dispose() {
    disposed = true;
  }

  return {
    dir,
    whenReady,
    list,
    get: getRecord,
    has,
    put,
    remove,
    removeMany,
    clear,
    trim,
    usage,
    indexSize: () => index.size,
    dispose,
  };
}

/** Exposed for tests that need to assert the accepted status set. */
export { ASK_STATUS_VALUES };
