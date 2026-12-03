/* Host-owned side-question records: one JSON file per record. */

import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  ASK_RECORD_LIMIT_DEFAULT_BYTES,
  ASK_STATUS_VALUES,
  normalizeAskRecord,
  readAskRecordLimit,
} from "./record.js";

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;
const RECORD_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;
const SOURCES_FILE = "migration-sources.json";
const SOURCES_VERSION = 1;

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
  } catch (error) {
    // Windows can refuse a replace while the target is open elsewhere; the host
    // is the only writer, so removing the old file and retrying is safe here.
    if (error?.code !== "EEXIST" && error?.code !== "EPERM") throw error;
    await unlink(target).catch(() => {});
    await rename(temporary, target);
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
  /** @type {Map<string, Map<string, string>>} source id -> old record id -> stored id */
  const sources = new Map();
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

  async function readSources() {
    try {
      const raw = await readFile(join(dir, SOURCES_FILE), "utf8");
      const parsed = JSON.parse(raw);
      if (parsed?.version !== SOURCES_VERSION || typeof parsed.sources !== "object") return;
      for (const [sourceId, mapping] of Object.entries(parsed.sources)) {
        if (mapping === null || typeof mapping !== "object") continue;
        const entries = new Map();
        for (const [from, to] of Object.entries(mapping)) {
          if (typeof from === "string" && typeof to === "string") entries.set(from, to);
        }
        sources.set(sourceId, entries);
      }
    } catch (error) {
      if (error?.code !== "ENOENT") {
        log.warn?.("[dsh-quick-switcher:ask] could not read migration sources", error);
      }
    }
  }

  async function writeSources() {
    await ensureDir();
    const payload = { version: SOURCES_VERSION, sources: {} };
    for (const [sourceId, mapping] of sources) {
      payload.sources[sourceId] = Object.fromEntries(mapping);
    }
    await writeAtomic(join(dir, SOURCES_FILE), JSON.stringify(payload));
  }

  /** Scan the directory, drop corrupt files from memory, and mark dead tasks. */
  async function load() {
    try {
      await readSources();
      await ensureDir();
      const entries = await readdir(dir, { withFileTypes: true });
      let interrupted = 0;
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        if (entry.name === SOURCES_FILE) continue;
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
    // Keep migration sources: a record the user deleted must not come back if
    // the same old document is submitted again.
    return ids.length;
  }

  /**
   * Move the retired browser document into the host store.
   *
   * A source id makes the operation idempotent across two windows that read the
   * same old document. An id that another record already owns is remapped rather
   * than overwritten; the response carries the mapping so the client can replace
   * its cache with the stored copies.
   */
  async function migrate(values, sourceId, limit) {
    const list_ = Array.isArray(values) ? values : [];
    const source =
      typeof sourceId === "string" && sourceId !== "" ? sourceId : "unknown-source";
    let mapping = sources.get(source);
    if (mapping === undefined) {
      mapping = new Map();
      sources.set(source, mapping);
    }
    const migrated = [];
    for (const value of list_) {
      const record = normalizeAskRecord(value, { keepRunning: false });
      if (record === null) continue;
      const previous = mapping.get(record.id);
      if (previous !== undefined) {
        // This source already owned the record. If the user has since cleared
        // or evicted it, a repeated migration must not resurrect it.
        const existing = records.get(previous);
        if (existing !== undefined) migrated.push(existing);
        continue;
      }
      let id = record.id;
      if (records.has(id)) id = newAskRecordId();
      const stored = { ...record, id };
      await put(stored);
      mapping.set(record.id, id);
      migrated.push(stored);
    }
    await writeSources();
    await trim(limit);
    // Trimming may have dropped some migrated records; return what still exists.
    return migrated.filter((record) => records.has(record.id));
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
    migrate,
    trim,
    usage,
    indexSize: () => index.size,
    dispose,
  };
}

/** Exposed for tests that need to assert the accepted status set. */
export { ASK_STATUS_VALUES };
