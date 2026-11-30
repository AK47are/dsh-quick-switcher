import assert from "node:assert/strict";
import test from "node:test";
import { filterSessions } from "../src/modules/sessions/search.js";

function entry(id, title, idKey, metaLower = "") {
  return {
    id,
    title,
    titleLower: title.toLocaleLowerCase(),
    metaLower,
    idKey,
    updatedAt: 0,
  };
}

const idEntries = [
  entry("s1", "Release notes", "63cb1fd127b34b86"),
  entry("s2", "Parser fix", "deadbeefcafe0000"),
];

test("an id matches from its head at any query length", () => {
  assert.deepEqual(
    filterSessions(idEntries, "6").map((row) => row.entry.id),
    ["s1"],
  );
  assert.deepEqual(
    filterSessions(idEntries, "63").map((row) => row.entry.id),
    ["s1"],
  );
  assert.deepEqual(
    filterSessions(idEntries, "63cb").map((row) => row.entry.id),
    ["s1"],
  );
  assert.deepEqual(filterSessions(idEntries, "1fd1"), []);
});

test("a one-letter query matches an id only from its head", () => {
  const rows = [entry("s1", "Inbox", "deadbeefcafe")];
  assert.deepEqual(
    filterSessions(rows, "d").map((row) => row.entry.id),
    ["s1"],
  );
  assert.deepEqual(filterSessions(rows, "a"), []);
});

test("a query that normalizes to an empty key matches no id", () => {
  const rows = [entry("s1", "Inbox", "deadbeefcafe")];
  assert.deepEqual(filterSessions(rows, "-"), []);
  assert.deepEqual(filterSessions(rows, "session-"), []);
});

test("a pasted id matches with its session prefix and hyphens", () => {
  const rows = filterSessions(idEntries, "session-63cb1fd1-27b3-4b86");
  assert.deepEqual(
    rows.map((row) => row.entry.id),
    ["s1"],
  );
  assert.equal(rows[0].positions.size, 0);
  assert.deepEqual(
    filterSessions(idEntries, "63CB1FD1").map((row) => row.entry.id),
    ["s1"],
  );
});

test("a title hit outranks an id hit", () => {
  const rows = [
    entry("by-id", "Inbox", "63cb1fd127b3"),
    entry("by-title", "63cb notes", ""),
  ];
  assert.deepEqual(
    filterSessions(rows, "63cb").map((row) => row.entry.id),
    ["by-title", "by-id"],
  );
});

test("an entry without an id key never matches by id", () => {
  assert.deepEqual(filterSessions([entry("s1", "Inbox", undefined)], "63cb"), []);
});
