import assert from "node:assert/strict";
import test from "node:test";
import files from "../src/modules/files/client.js";
import { IGNORED_PATH } from "../src/modules/files/shared.js";

const t = (key, params) => {
  if (params === undefined) return key;
  if (Object.hasOwn(params, "reason")) return `${key}:${params.reason}`;
  if (Object.hasOwn(params, "count")) return `${key}:${params.count}`;
  return key;
};

function panelOf(overrides = {}) {
  return {
    currentSessionId: "s1",
    notifications: 0,
    notify() {
      this.notifications += 1;
    },
    close(options) {
      this.closed = options ?? true;
    },
    setQuery(query, options) {
      this.query = { query, options };
    },
    setError(text) {
      this.error = text;
    },
    ...overrides,
  };
}

/** A settings scope with the same synchronous emit the real store has. */
function createSettings(initial = {}) {
  const values = new Map(Object.entries(initial));
  const listeners = new Set();
  return {
    get: (fieldId) => values.get(fieldId),
    set(fieldId, value) {
      values.set(fieldId, value);
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function createHarness({ references, sidebarRight, settings } = {}) {
  const scope = settings ?? createSettings();
  const api = {
    id: "files",
    t,
    services: {},
    shared: { store: () => ({ getSnapshot: () => null, publish() {}, subscribe: () => () => {} }) },
    get(name) {
      if (name === "remote.fileReferences") return references;
      if (name === "sidebarRight") return sidebarRight;
      return undefined;
    },
    effect: (callback) => {
      const dispose = callback();
      return typeof dispose === "function" ? dispose : () => {};
    },
    settings: scope,
    log: {},
  };
  const spec = files.setup(api);
  const panel = panelOf();
  const mounted = spec.mount(panel);
  const matcher = mounted.matchers[0];
  return { api, spec, panel, mounted, matcher, settings: scope };
}

/** A Host stand-in that records every query it is asked and answers one list. */
function referencesReturning(value) {
  return {
    calls: [],
    async list(sessionId, filter) {
      this.calls.push([sessionId, filter]);
      return { ok: true, value };
    },
  };
}

function harnessWith(value, sidebarRight, settings) {
  const references = referencesReturning(value);
  return {
    ...createHarness({ references, sidebarRight, settings }),
    references,
  };
}

/** Settle one query against the harness's fixed Host result. */
async function settled(harness, query) {
  const state = harness.matcher.match(query, harness.panel);
  harness.matcher.view(state, harness.panel).load();
  await new Promise((resolve) => setTimeout(resolve, 180));
  return { state, view: harness.matcher.view(state, harness.panel) };
}

/** Answer every ignore check with one fixed body and record the requests. */
async function withIgnoreAnswer(answer, run) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: true, json: async () => answer };
  };
  try {
    return { result: await run(), calls };
  } finally {
    globalThis.fetch = original;
  }
}

function candidates() {
  return [
    { path: "src", kind: "directory" },
    { path: "README.md", kind: "file" },
    { path: "src/app.js", kind: "file" },
  ];
}

test("only the at prefix claims the query and no session explains itself", () => {
  const harness = createHarness();
  assert.equal(harness.matcher.match("x", harness.panel), null);
  const state = harness.matcher.match("@", panelOf({ currentSessionId: null }));
  assert.deepEqual(state, { filter: "", sessionId: null });
  const view = harness.matcher.view(state, harness.panel);
  assert.deepEqual(view.rows, []);
  assert.equal(view.emptyText, "filesNoSession");
});

test("the module declares the ignore switch with showing as the default", () => {
  const harness = createHarness();
  const field = harness.spec.settings.groups[0].fields[0];
  assert.equal(field.id, "showIgnoredFiles");
  assert.equal(field.type, "boolean");
  assert.equal(field.default, true);
  assert.equal(field.labelKey, "settingsShowIgnoredTitle");
});

test("a settled search lists files only and puts the location on the same row", async () => {
  const harness = harnessWith(candidates());
  const state = harness.matcher.match("@", harness.panel);
  const loading = harness.matcher.view(state, harness.panel);
  assert.equal(loading.emptyText, "filesLoading");
  loading.load();
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(harness.panel.notifications, 1);

  const view = harness.matcher.view(state, harness.panel);
  assert.equal(view.rows.length, 2);
  assert.equal(view.rows[0].key, "file:README.md");
  assert.equal(view.rows[0].title, "README.md");
  assert.equal(view.rows[0].meta, undefined);
  assert.equal(view.rows[0].positions, null);
  assert.equal(view.rows[0].mainClassName, "dqs-file-main");
  assert.equal(view.rows[0].className, "dqs-file-row");
  assert.equal(view.rows[1].key, "file:src/app.js");
  assert.equal(view.rows[1].title, "app.js");
  assert.equal(view.rows[1].meta.length, 1);
  assert.equal(view.rows[1].meta[0].text, "src");
  assert.equal(view.rows[1].meta[0].className, "dqs-file-location");
  assert.equal(view.count, "countFiles:2");
  assert.equal(view.emptyText, null);
});

test("a query's surrounding space is trimmed before the Host is asked", async () => {
  const harness = harnessWith([{ path: "src/app.js", kind: "file" }]);
  const { view } = await settled(harness, "@  app  ");
  assert.deepEqual(harness.references.calls, [["s1", "app"]]);
  assert.equal(view.rows.length, 1);
  assert.deepEqual([...view.rows[0].positions], [0, 1, 2]);
});

test("the location is left out when the query already names its directory", async () => {
  const listing = await settled(
    harnessWith([{ path: "src/app.js", kind: "file" }]),
    "@src/",
  );
  assert.equal(listing.view.rows[0].meta, undefined);
  assert.equal(listing.view.rows[0].positions, null);

  const fragment = await settled(
    harnessWith([{ path: "src/module.js", kind: "file" }]),
    "@src/mod",
  );
  assert.equal(fragment.view.rows[0].meta, undefined);
  assert.deepEqual([...fragment.view.rows[0].positions], [0, 1, 2]);
});

test("a match found only in the path marks the location", async () => {
  const { view } = await settled(harnessWith([{ path: "src/app.js", kind: "file" }]), "@rc");
  assert.equal(view.rows[0].positions, null);
  assert.deepEqual([...view.rows[0].meta[0].positions], [1, 2]);
});

test("a fragment spanning the directory and the name marks both fields", async () => {
  const { view } = await settled(harnessWith([{ path: "src/app.js", kind: "file" }]), "@srcapp");
  assert.deepEqual([...view.rows[0].positions], [0, 1, 2]);
  assert.deepEqual([...view.rows[0].meta[0].positions], [0, 1, 2]);
});

test("a file row opens the preview on Enter and hands over the focus", async () => {
  const opened = [];
  const harness = harnessWith([{ path: "src/app.js", kind: "file" }], {
    openResource: (address) => opened.push(address),
  });
  const { view } = await settled(harness, "@app");

  view.rows[0].run();
  assert.equal(opened.length, 1);
  assert.match(opened[0], /^dsh-resource:\/\/file\/session\/s1\/src\/app\.js$/u);
  assert.deepEqual(harness.panel.closed, { restoreFocus: false });

  view.rows[0].shiftRun();
  assert.equal(opened.length, 2);
  assert.equal(harness.panel.closed, true);
});

test("an open failure keeps the overlay and reports the file error", async () => {
  const harness = harnessWith([{ path: "src/app.js", kind: "file" }]);
  const { view } = await settled(harness, "@app");
  view.rows[0].run();
  assert.equal(harness.panel.error, "fileOpenFailed");
  assert.equal(harness.panel.closed, undefined);
});

test("alt+i flips the ignore switch and asks the host again", async () => {
  const harness = harnessWith([{ path: "src/app.js", kind: "file" }]);
  const { state, view } = await settled(harness, "@app");
  assert.equal(harness.panel.notifications, 1);

  assert.equal(view.keydown({ key: "i", altKey: true }), true);
  assert.equal(harness.settings.get("showIgnoredFiles"), false);
  assert.equal(harness.panel.notifications, 2);

  const { calls } = await withIgnoreAnswer({ ok: true, ignored: [] }, async () => {
    const reloaded = harness.matcher.view(state, harness.panel);
    assert.equal(reloaded.emptyText, "filesLoading");
    reloaded.load();
    await new Promise((resolve) => setTimeout(resolve, 180));
    return harness.matcher.view(state, harness.panel);
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, IGNORED_PATH);
  assert.deepEqual(calls[0].body, { sessionId: "s1", paths: ["src/app.js"] });
});

test("alt+i ignores other modifiers and every plain letter", async () => {
  const harness = harnessWith([{ path: "src/app.js", kind: "file" }]);
  const { view } = await settled(harness, "@app");
  assert.equal(view.keydown({ key: "i" }), false);
  assert.equal(view.keydown({ key: "i", altKey: true, shiftKey: true }), false);
  assert.equal(view.keydown({ key: "i", altKey: true, ctrlKey: true }), false);
  assert.equal(view.keydown({ key: "h", altKey: true }), false);
  assert.equal(view.keydown({ key: "i", altKey: true, repeat: true }), false);
  // A physical key that is not I wins over the letter: layouts can make Alt+I
  // type something entirely different.
  assert.equal(view.keydown({ key: "i", code: "KeyH", altKey: true }), false);
  assert.equal(harness.settings.get("showIgnoredFiles"), undefined);
});

test("alt+i follows the physical key when the layout types a dead key", async () => {
  const harness = harnessWith([{ path: "src/app.js", kind: "file" }]);
  const { view } = await settled(harness, "@app");
  assert.equal(view.keydown({ key: "ˆ", code: "KeyI", altKey: true }), true);
  assert.equal(harness.settings.get("showIgnoredFiles"), false);
});

test("candidates git ignores are dropped and the rest stay", async () => {
  const harness = harnessWith(
    [
      { path: "src/app.js", kind: "file" },
      { path: "src/main.js", kind: "file" },
    ],
    undefined,
    createSettings({ showIgnoredFiles: false }),
  );
  const { result } = await withIgnoreAnswer({ ok: true, ignored: ["src/app.js"] }, () =>
    settled(harness, "@"),
  );
  assert.deepEqual(
    result.view.rows.map((row) => row.title),
    ["main.js"],
  );
  assert.equal(result.view.count, "countFiles:1");
  assert.equal(result.view.note, null);
});

test("a failed ignore check keeps every row and says so", async () => {
  const harness = harnessWith(
    [{ path: "src/app.js", kind: "file" }],
    undefined,
    createSettings({ showIgnoredFiles: false }),
  );
  const { result } = await withIgnoreAnswer({ ok: false, code: "no-git" }, () =>
    settled(harness, "@"),
  );
  assert.equal(result.view.rows.length, 1);
  assert.equal(result.view.note, "filesIgnoredUnavailable");
});

test("a result whose files are all ignored says so", async () => {
  const harness = harnessWith(
    [{ path: "src/app.js", kind: "file" }],
    undefined,
    createSettings({ showIgnoredFiles: false }),
  );
  const { result } = await withIgnoreAnswer({ ok: true, ignored: ["src/app.js"] }, () =>
    settled(harness, "@"),
  );
  assert.deepEqual(result.view.rows, []);
  assert.equal(result.view.emptyText, "filesAllIgnored");
});

test("a listing that holds only directories says so instead of claiming no match", async () => {
  const folders = await settled(
    harnessWith([
      { path: "src", kind: "directory" },
      { path: "tests", kind: "directory" },
    ]),
    "@",
  );
  assert.deepEqual(folders.view.rows, []);
  assert.equal(folders.view.emptyText, "filesOnlyDirectories");

  const nothing = await settled(harnessWith([]), "@zzz");
  assert.equal(nothing.view.emptyText, "filesEmpty");
});

test("a Host failure is shown with its reason", async () => {
  const harness = createHarness({
    references: {
      async list() {
        return { ok: false, error: { code: "index", message: "not ready" } };
      },
    },
  });
  const state = harness.matcher.match("@", harness.panel);
  harness.matcher.view(state, harness.panel).load();
  await new Promise((resolve) => setTimeout(resolve, 180));
  const view = harness.matcher.view(state, harness.panel);
  assert.equal(view.emptyText, "filesFailedWithReason:index: not ready");
});

test("a missing file service degrades to the error state, not a crash", async () => {
  const harness = createHarness();
  const state = harness.matcher.match("@", harness.panel);
  harness.matcher.view(state, harness.panel).load();
  assert.equal(harness.panel.notifications, 1);
  const view = harness.matcher.view(state, harness.panel);
  assert.equal(view.emptyText, "filesFailedWithReason:search");
});

test("closing the panel aborts the pending search", () => {
  const references = {
    list() {
      return new Promise(() => {});
    },
  };
  const harness = createHarness({ references });
  const state = harness.matcher.match("@", harness.panel);
  harness.matcher.view(state, harness.panel).load();
  harness.mounted.dispose();
  assert.equal(harness.panel.notifications, 0);
});
