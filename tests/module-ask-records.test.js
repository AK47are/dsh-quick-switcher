import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createAskRecords,
  isAskRecordId,
  resolveAskRecordsDir,
} from "../src/modules/ask/records.js";

function tempDir() {
  return mkdtempSync(join(tmpdir(), "dqs-ask-records-"));
}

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
    status: "done",
    error: null,
    atSeq: 0,
    startedAt: 1,
    finishedAt: 2,
    ...overrides,
  };
}

function recordFiles(dir) {
  return readdirSync(dir).filter((name) => name.endsWith(".json") && name !== "migration-sources.json");
}

test("records are one JSON file each and list newest first", async () => {
  const dir = tempDir();
  const records = createAskRecords({ directory: dir });
  await records.whenReady();
  await records.put(record("ask-1", { startedAt: 10 }));
  await records.put(record("ask-2", { startedAt: 20, sessionId: "s2" }));

  assert.deepEqual(records.list("s1").map((item) => item.id), ["ask-1"]);
  assert.deepEqual(records.list("s2").map((item) => item.id), ["ask-2"]);
  assert.equal(records.get("ask-1").question, "why?");
  assert.equal(records.has("ask-2"), true);
  assert.equal(records.usage().count, 2);
  assert.ok(records.usage().bytes > 0);
  assert.deepEqual(recordFiles(dir).sort(), ["ask-1.json", "ask-2.json"]);
  records.dispose();
});

test("the startup scan marks a running record as interrupted", async () => {
  const dir = tempDir();
  const first = createAskRecords({ directory: dir });
  await first.whenReady();
  await first.put(record("ask-live", { status: "running", finishedAt: null }));
  first.dispose();

  const second = createAskRecords({ directory: dir });
  await second.whenReady();
  const restored = second.get("ask-live");
  assert.equal(restored.status, "aborted");
  assert.ok(Number.isFinite(restored.finishedAt));
  second.dispose();
});

test("a corrupt record file is skipped, not fatal", async () => {
  const dir = tempDir();
  writeFileSync(join(dir, "ask-bad.json"), "{not json", "utf8");
  const records = createAskRecords({ directory: dir });
  await records.whenReady();
  assert.equal(records.get("ask-bad"), null);
  await records.put(record("ask-good"));
  assert.equal(records.get("ask-good").id, "ask-good");
  records.dispose();
});

test("the byte cap trims settled records but keeps running ones", async () => {
  const dir = tempDir();
  const records = createAskRecords({ directory: dir });
  await records.whenReady();
  await records.put(record("ask-old", { startedAt: 1 }));
  await records.put(record("ask-new", { startedAt: 2 }));
  await records.put(record("ask-live", { startedAt: 3, status: "running", finishedAt: null }));
  await records.trim(1);
  assert.deepEqual(records.list().map((item) => item.id), ["ask-live"]);
  records.dispose();
});

test("migration is idempotent per source and remaps a colliding id", async () => {
  const dir = tempDir();
  const records = createAskRecords({ directory: dir });
  await records.whenReady();
  const old = record("ask-1", { question: "from browser" });
  const first = await records.migrate([old], "legacy-a", 1024 * 1024);
  assert.deepEqual(first.map((item) => item.id), ["ask-1"]);
  const second = await records.migrate([old], "legacy-a", 1024 * 1024);
  assert.deepEqual(second.map((item) => item.id), ["ask-1"]);
  assert.equal(records.usage().count, 1);

  const collision = await records.migrate(
    [record("ask-1", { question: "other browser", startedAt: 5 })],
    "legacy-b",
    1024 * 1024,
  );
  assert.equal(collision.length, 1);
  assert.notEqual(collision[0].id, "ask-1");
  assert.equal(collision[0].question, "other browser");
  assert.equal(records.usage().count, 2);
  records.dispose();
});

test("clearing removes record files and keeps migration sources", async () => {
  const dir = tempDir();
  const records = createAskRecords({ directory: dir });
  await records.whenReady();
  await records.migrate([record("ask-1")], "legacy-a", 1024 * 1024);
  await records.put(record("ask-2"));
  const removed = await records.clear();
  assert.equal(removed, 2);
  assert.deepEqual(records.list(), []);
  assert.deepEqual(recordFiles(dir), []);
  // The source marker survives, so the same old document is not reimported.
  const again = await records.migrate([record("ask-1")], "legacy-a", 1024 * 1024);
  assert.equal(again.length, 0);
  records.dispose();
});

test("the records directory resolves through the host services", () => {
  const joined = resolveAskRecordsDir((name) =>
    name === "dshHomePath" ? (...segments) => join("C:/tmp/dsh", ...segments) : undefined,
  );
  assert.equal(joined, join("C:/tmp/dsh", "plugin-data", "dsh-quick-switcher", "ask-records"));

  const profiled = resolveAskRecordsDir((name) =>
    name === "profileContext" ? { home: join("C:/tmp/profile") } : undefined,
  );
  assert.equal(
    profiled,
    join("C:/tmp/profile", "plugin-data", "dsh-quick-switcher", "ask-records"),
  );
});

test("record ids cannot name paths outside the directory", () => {
  assert.equal(isAskRecordId("ask-1"), true);
  assert.equal(isAskRecordId("ask-0123-abcd"), true);
  assert.equal(isAskRecordId("../escape"), false);
  assert.equal(isAskRecordId("a/b"), false);
  assert.equal(isAskRecordId(""), false);
  assert.equal(isAskRecordId("ask-1.json"), false);
});
