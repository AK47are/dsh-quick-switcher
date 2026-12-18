import assert from "node:assert/strict";
import test from "node:test";
import {
  collectBundleEntries,
  collectItemEntries,
  collectPanelEntries,
  collectTabEntries,
  createPanelStore,
  resolvePanelLabel,
} from "../src/modules/panels/logic.js";

/** Registrations shaped like the slot entries the sidebar also reads. */
const registrations = [
  { options: { id: "schedules", order: 10, label: () => "自动化任务" } },
  { options: { id: "plugins", order: 0, label: () => "插件" } },
];

test("labels resolve from strings, functions, and language maps", () => {
  assert.equal(resolvePanelLabel("插件"), "插件");
  assert.equal(resolvePanelLabel("  插件  "), "插件");
  assert.equal(resolvePanelLabel(() => "Automation tasks"), "Automation tasks");
  assert.equal(resolvePanelLabel({ zh: "插件", en: "Plugins" }, "en"), "Plugins");
  assert.equal(resolvePanelLabel({ zh: "插件", en: "Plugins" }, "de"), "插件");
  assert.equal(resolvePanelLabel({ ja: "プラグイン" }, "de"), "プラグイン");
  assert.equal(resolvePanelLabel(undefined), "");
  assert.equal(resolvePanelLabel(42), "");
});

test("a throwing or empty label never takes the list down", () => {
  assert.equal(
    resolvePanelLabel(() => {
      throw new Error("boom");
    }),
    "",
  );
  assert.equal(resolvePanelLabel(() => ""), "");
  assert.equal(resolvePanelLabel({ zh: "   " }), "");
});

test("entries follow registration order and fall back to the id", () => {
  const entries = collectPanelEntries(registrations);
  assert.deepEqual(
    entries.map((entry) => entry.id),
    ["plugins", "schedules"],
  );
  assert.deepEqual(
    entries.map((entry) => entry.title),
    ["插件", "自动化任务"],
  );
  assert.deepEqual(
    entries.map((entry) => entry.idText),
    ["plugins", "schedules"],
  );
  assert.deepEqual(
    entries.map((entry) => entry.key),
    ["p:plugins", "p:schedules"],
  );
  assert.equal(entries[0].kind, "panel");
  assert.equal(entries[0].metaLower, "plugins");
  assert.equal(entries[0].titleLower, "插件");
  assert.equal(entries[0].metaText, "plugins");
});

test("equal orders keep their arrival order and duplicate ids collapse", () => {
  const entries = collectPanelEntries([
    { options: { id: "b", label: "B" } },
    { options: { id: "a", label: "A" } },
    { options: { id: "b", label: "B again" } },
    { options: { id: "", label: "nameless" } },
    { options: { label: "no id" } },
  ]);
  assert.deepEqual(
    entries.map((entry) => entry.id),
    ["b", "a"],
  );
  assert.equal(entries[0].title, "B");
});

test("a label equal to the id does not repeat it under the title", () => {
  const [entry] = collectPanelEntries([{ options: { id: "plugins" } }]);
  assert.equal(entry.title, "plugins");
  assert.equal(entry.idText, "");
  assert.equal(entry.metaText, "");
});

test("the page store notifies only when the entries actually change", () => {
  let next = collectPanelEntries(registrations);
  let calls = 0;
  const store = createPanelStore(() => next);
  const unsubscribe = store.subscribe(() => {
    calls += 1;
  });

  store.refresh();
  assert.equal(calls, 1);
  assert.equal(store.getSnapshot().length, 2);

  next = collectPanelEntries(registrations);
  store.refresh();
  assert.equal(calls, 1, "an equal list must not re-render the overlay");

  next = collectPanelEntries([
    ...registrations,
    { options: { id: "third", order: 20, label: "Third" } },
  ]);
  store.refresh();
  assert.equal(calls, 2);
  assert.equal(store.getSnapshot().length, 3);

  next = collectPanelEntries([
    ...registrations.map((entry) =>
      entry.options.id === "plugins"
        ? { options: { ...entry.options, label: () => "插件管理" } }
        : entry,
    ),
    { options: { id: "third", order: 20, label: "Third" } },
  ]);
  store.refresh();
  assert.equal(calls, 3, "a renamed label changes the snapshot");

  unsubscribe();
  next = collectPanelEntries([]);
  store.refresh();
  assert.equal(calls, 3);
  assert.deepEqual(store.getSnapshot(), []);
});

test("contributed tabs carry the Plugins breadcrumb and keep registration order", () => {
  const tabs = collectTabEntries(
    [
      { options: { id: "discover", order: 20, label: () => "发现" } },
      { options: { id: "connectors", order: 10, label: "连接器" } },
    ],
    "插件",
    "zh",
  );
  assert.deepEqual(
    tabs.map((entry) => entry.key),
    ["t:connectors", "t:discover"],
  );
  assert.deepEqual(
    tabs.map((entry) => entry.title),
    ["连接器", "发现"],
  );
  assert.deepEqual(
    tabs.map((entry) => entry.metaText),
    ["插件 › connectors", "插件 › discover"],
  );
  assert.equal(tabs[0].kind, "tab");
  assert.equal(tabs[0].metaLower, "connectors");
  assert.ok(!tabs[0].metaLower.includes("插件"), "the parent name is not a search field");
});

test("a tab label equal to its id shows only the parent breadcrumb", () => {
  const [tab] = collectTabEntries(
    [{ options: { id: "connectors" } }],
    "Plugins",
    "en",
  );
  assert.equal(tab.title, "connectors");
  assert.equal(tab.metaText, "Plugins");
});

test("official configuration items use their ledger order and fallback to the id", () => {
  const items = collectItemEntries(
    [
      { options: { id: "shell", order: 40, label: () => "Shell" } },
      { options: { id: "subagent", order: 10, label: () => "子代理" } },
      { options: { id: "agent-loop", order: 30 } },
      { options: { id: "subagent", order: 50, label: "重复" } },
    ],
    "插件",
    "zh",
  );
  assert.deepEqual(
    items.map((entry) => entry.id),
    ["subagent", "agent-loop", "shell"],
  );
  assert.deepEqual(
    items.map((entry) => entry.key),
    ["i:subagent", "i:agent-loop", "i:shell"],
  );
  assert.deepEqual(
    items.map((entry) => entry.metaText),
    ["插件 › subagent", "插件", "插件 › shell"],
  );
  assert.equal(items[1].title, "agent-loop");
  assert.equal(items[1].metaText, "插件");
});

/** Bundle records shaped like pluginManager.listBundles returns them. */
const bundles = [
  {
    name: "dsh-remote-web",
    installed: true,
    enabled: false,
    official: false,
    meta: { title: { zh: "远程访问", en: "Remote Access" } },
  },
  {
    name: "dsh-quick-switcher",
    installed: true,
    enabled: true,
    official: false,
    meta: { title: "Quick Switcher" },
  },
  {
    name: "@deepseek-ai/dsh-experimental-forge-bundle",
    installed: false,
    enabled: true,
    official: true,
    meta: { title: { zh: "锻造工坊", en: "Forge" } },
  },
  {
    name: "@deepseek-ai/dsh-subagent-codex",
    installed: false,
    enabled: false,
    official: true,
    meta: { title: "Codex" },
  },
  {
    name: "@deepseek-ai/dsh-experimental-liveshare",
    installed: false,
    enabled: false,
    official: true,
    listedByDefault: false,
    meta: { title: "LiveShare" },
  },
  {
    name: "@deepseek-ai/dsh-experimental-tool-worktree",
    installed: false,
    enabled: true,
    official: true,
    optional: true,
    meta: { title: "Worktree" },
  },
  {
    name: "@deepseek-ai/dsh-office-frame-forwarding-bundle",
    installed: false,
    enabled: false,
    official: true,
    meta: { title: "Office Frame" },
  },
  {
    name: "plain-library",
    installed: true,
    enabled: true,
    official: false,
  },
  {
    name: "not-installed-community",
    installed: false,
    enabled: false,
    official: false,
    meta: { title: "Community" },
  },
];

test("bundle pages include installed community plugins and visible official cards", () => {
  const entries = collectBundleEntries(bundles, [], {
    activeLocale: "zh",
    isDesktop: false,
    parentTitle: "插件",
  });
  assert.deepEqual(
    entries.map((entry) => entry.id),
    [
      "@deepseek-ai/dsh-experimental-forge-bundle",
      "@deepseek-ai/dsh-subagent-codex",
      "dsh-quick-switcher",
      "dsh-remote-web",
      "plain-library",
    ],
  );
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  assert.equal(byId.get("dsh-remote-web").title, "远程访问");
  assert.equal(byId.get("dsh-remote-web").metaText, "插件 › dsh-remote-web");
  assert.equal(byId.get("dsh-remote-web").key, "b:dsh-remote-web");
  assert.equal(byId.get("dsh-remote-web").kind, "bundle");
  assert.equal(byId.get("dsh-remote-web").metaLower, "dsh-remote-web");
  assert.equal(byId.get("dsh-remote-web").titleLower, "远程访问");
  assert.equal(byId.get("dsh-subagent-codex"), undefined);
  assert.equal(byId.get("plain-library").title, "plain-library");
  assert.equal(byId.get("plain-library").metaText, "插件");
  assert.equal(byId.get("not-installed-community"), undefined);
  assert.equal(byId.get("dsh-experimental-tool-worktree"), undefined);
  assert.equal(byId.get("dsh-office-frame-forwarding-bundle"), undefined);
});

test("disabled installations stay listed and titles follow the active locale", () => {
  const english = collectBundleEntries(bundles, [], {
    activeLocale: "en",
    isDesktop: false,
    parentTitle: "Plugins",
  });
  const remote = english.find((entry) => entry.id === "dsh-remote-web");
  assert.equal(remote.title, "Remote Access");
  assert.equal(remote.metaText, "Plugins › dsh-remote-web");
  assert.equal(
    english.find((entry) => entry.id === "@deepseek-ai/dsh-experimental-forge-bundle").title,
    "Forge",
  );
});

test("the desktop renderer additionally lists its desktop-only bundle", () => {
  const desktop = collectBundleEntries(bundles, [], {
    activeLocale: "en",
    isDesktop: true,
    parentTitle: "Plugins",
  });
  assert.ok(
    desktop.some((entry) => entry.id === "@deepseek-ai/dsh-office-frame-forwarding-bundle"),
  );
  assert.ok(!desktop.some((entry) => entry.id.includes("tool-worktree")));
});

test("a default-hidden bundle appears only while installed, enabled or running", () => {
  const hidden = {
    name: "@deepseek-ai/dsh-experimental-liveshare",
    official: true,
    installed: false,
    enabled: false,
    listedByDefault: false,
    rows: [{ entryId: "live-row" }],
    meta: { title: "LiveShare" },
  };
  const collect = (bundle, livePlugins = []) =>
    collectBundleEntries([bundle], livePlugins, {
      activeLocale: "en",
      isDesktop: false,
      parentTitle: "Plugins",
    });

  assert.equal(collect(hidden).length, 0);
  assert.equal(collect(hidden, [{ entryId: "live-row", enabled: false }]).length, 0);
  assert.equal(collect(hidden, [{ entryId: "live-row", enabled: true }]).length, 1);
  assert.equal(collect({ ...hidden, enabled: true }).length, 1);
  assert.equal(collect({ ...hidden, installed: true }).length, 1);
  assert.equal(
    collect({ ...hidden, rows: [{ entryId: "live-row", enabled: true }] }).length,
    1,
  );
});
