import assert from "node:assert/strict";
import test from "node:test";
import {
  fileAddress,
  normalizeLocation,
  splitFilePath,
  splitQuery,
} from "../src/modules/files/path.js";

test("splitFilePath returns the parent directory and the raw name", () => {
  assert.deepEqual(splitFilePath("src/components/App.tsx"), {
    directory: "src/components",
    name: "App.tsx",
  });
  assert.deepEqual(splitFilePath("README.md"), { directory: "", name: "README.md" });
});

test("splitFilePath normalizes backslashes and drops trailing separators", () => {
  assert.deepEqual(splitFilePath("src\\main.js"), { directory: "src", name: "main.js" });
  assert.deepEqual(splitFilePath("src/"), { directory: "", name: "src" });
  assert.deepEqual(splitFilePath("src/nested/"), {
    directory: "src",
    name: "nested",
  });
});

test("splitQuery keeps the trailing separator that asks for a listing", () => {
  assert.deepEqual(splitQuery("src"), { directory: "", fragment: "src" });
  assert.deepEqual(splitQuery("src/"), { directory: "src", fragment: "" });
  assert.deepEqual(splitQuery("src/mod"), { directory: "src", fragment: "mod" });
  assert.deepEqual(splitQuery("./src/mod"), { directory: "./src", fragment: "mod" });
  assert.deepEqual(splitQuery("src\\mod"), { directory: "src", fragment: "mod" });
  assert.deepEqual(splitQuery(""), { directory: "", fragment: "" });
});

test("normalizeLocation makes every spelling of one directory compare equal", () => {
  assert.equal(normalizeLocation("./src"), "src");
  assert.equal(normalizeLocation("src/"), "src");
  assert.equal(normalizeLocation("src\\nested"), "src/nested");
  assert.equal(normalizeLocation("./"), "");
  assert.equal(normalizeLocation(""), "");
});

test("fileAddress encodes the session and each path segment", () => {
  assert.equal(
    fileAddress("s-1", "src/my file.ts"),
    "dsh-resource://file/session/s-1/src/my%20file.ts",
  );
});

test("fileAddress keeps drive colons literal and drops leading ./", () => {
  assert.equal(
    fileAddress("s 1", "./C:\\work\\a.ts"),
    "dsh-resource://file/session/s%201/C:/work/a.ts",
  );
});

test("fileAddress keeps absolute leading slashes and drops inner empties", () => {
  assert.equal(
    fileAddress("s1", "//src//a.ts"),
    "dsh-resource://file/session/s1///src/a.ts",
  );
  assert.equal(
    fileAddress("s1", "/home/me/a.ts"),
    "dsh-resource://file/session/s1//home/me/a.ts",
  );
  assert.equal(
    fileAddress("s1", "//server/share/a.ts"),
    "dsh-resource://file/session/s1///server/share/a.ts",
  );
});

