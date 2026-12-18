import assert from "node:assert/strict";
import test from "node:test";
import panels from "../src/modules/panels/client.js";

const t = (key, params) =>
  params !== undefined && Object.hasOwn(params, "count") ? `${key}:${params.count}` : key;

const flush = () => new Promise((resolve) => setImmediate(resolve));

function createNavigation() {
  const calls = [];
  return {
    calls,
    api: {
      openList() {
        calls.push(["openList"]);
      },
      openItem(id) {
        calls.push(["openItem", id]);
      },
      openBundle(name) {
        calls.push(["openBundle", name]);
      },
    },
  };
}

function createRemoteManager({ bundles = [], livePlugins = [] } = {}) {
  return {
    calls: { bundles: 0, plugins: 0 },
    bundles,
    livePlugins,
    failBundles: false,
    failPlugins: false,
    async listBundles() {
      this.calls.bundles += 1;
      return this.failBundles
        ? { ok: false, error: { code: "failed", message: "no list" } }
        : { ok: true, value: this.bundles };
    },
    async listPlugins() {
      this.calls.plugins += 1;
      return this.failPlugins
        ? { ok: false, error: { code: "failed", message: "no plugins" } }
        : { ok: true, value: this.livePlugins };
    },
  };
}

function createNavHandle(initial = { view: { kind: "list" }, tab: "installed" }) {
  let snapshot = initial;
  const listeners = new Set();
  const calls = [];
  function emit() {
    for (const listener of [...listeners]) listener();
  }
  const instance = {
    actions: {
      setTab(id) {
        calls.push(["setTab", id]);
        snapshot = { ...snapshot, tab: id };
        emit();
      },
      setView(view) {
        calls.push(["setView", view]);
        snapshot = { ...snapshot, view };
        emit();
      },
    },
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setState(next) {
      snapshot = next;
      emit();
    },
  };
  return { handle: { create: () => instance }, instance, calls };
}

function createHarness({
  registrations = [],
  tabs = [],
  items = [],
  active = "zh",
  navigation,
  pluginManager,
  navStore = true,
  navInitial,
  mainEntries,
} = {}) {
  const state = { registrations, tabs, items, active, navigation };
  const manager = pluginManager === undefined ? createRemoteManager() : pluginManager;
  const nav = navStore ? createNavHandle(navInitial) : null;
  state.mainEntries =
    mainEntries ?? (nav === null ? [] : [{ options: { key: "plugins" }, store: nav.handle }]);
  const slotListeners = new Map();
  const localeListeners = new Set();
  const remoteListeners = new Map();
  const connectionListeners = new Set();
  const selected = [];

  function emitSlot(name) {
    for (const listener of [...(slotListeners.get(name) ?? [])]) listener();
  }

  const api = {
    id: "panels",
    t,
    services: {
      slots: {
        entriesOfSlot: (name) => {
          if (name === "sidebar.panellist") return state.registrations;
          if (name === "plugins.tab") return state.tabs;
          if (name === "plugins.item") return state.items;
          if (name === "main") return state.mainEntries;
          return [];
        },
        subscribe: (name, listener) => {
          let listeners = slotListeners.get(name);
          if (listeners === undefined) {
            listeners = new Set();
            slotListeners.set(name, listeners);
          }
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      locale: {
        getSnapshot: () => ({ active: state.active }),
        subscribe: (listener) => {
          localeListeners.add(listener);
          return () => localeListeners.delete(listener);
        },
      },
      layout: {
        selectPanel(panelId) {
          selected.push(panelId);
        },
      },
    },
    get(name) {
      if (name === "pluginNavigation") return state.navigation;
      if (name === "remote.pluginManager") return manager;
      if (name === "remote") {
        return {
          $on(event, listener) {
            let listeners = remoteListeners.get(event);
            if (listeners === undefined) {
              listeners = new Set();
              remoteListeners.set(event, listeners);
            }
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        };
      }
      if (name === "connection") {
        return {
          generation: {
            subscribe(listener) {
              connectionListeners.add(listener);
              return () => connectionListeners.delete(listener);
            },
          },
        };
      }
      return undefined;
    },
    shared: {
      store: () => ({ getSnapshot: () => null, publish() {}, subscribe: () => () => {} }),
    },
    effect: (callback) => {
      const dispose = callback();
      return typeof dispose === "function" ? dispose : () => {};
    },
    settings: { get: () => undefined, set() {}, subscribe: () => () => {} },
    log: {},
  };
  const spec = panels.setup(api);
  return {
    api,
    spec,
    selected,
    manager,
    nav,
    remoteListeners,
    connectionListeners,
    setRegistrations(next) {
      state.registrations = next;
      emitSlot("sidebar.panellist");
    },
    setSlot(name, next) {
      if (name === "sidebar.panellist") state.registrations = next;
      else if (name === "plugins.tab") state.tabs = next;
      else if (name === "plugins.item") state.items = next;
      else if (name === "main") state.mainEntries = next;
      emitSlot(name);
    },
    setLocale(next) {
      state.active = next;
      for (const listener of [...localeListeners]) listener();
    },
    setNavigation(next) {
      state.navigation = next;
    },
    emitRemote(event) {
      for (const listener of [...(remoteListeners.get(event) ?? [])]) listener();
    },
    emitConnection() {
      for (const listener of [...connectionListeners]) listener();
    },
  };
}

function panelOf(overrides = {}) {
  return {
    activePanelId: null,
    notifications: 0,
    close(options) {
      this.closed = options ?? true;
    },
    setError(text) {
      this.error = text;
    },
    notify() {
      this.notifications += 1;
    },
    ...overrides,
  };
}

const remoteBundle = {
  name: "dsh-remote-web",
  installed: true,
  enabled: false,
  official: false,
  meta: { title: { zh: "远程访问", en: "Remote Access" } },
  rows: [],
};
const switcherBundle = {
  name: "dsh-quick-switcher",
  installed: true,
  enabled: true,
  official: false,
  meta: { title: "快速切换器" },
  rows: [],
};
const forgeBundle = {
  name: "@deepseek-ai/dsh-experimental-forge-bundle",
  installed: false,
  enabled: true,
  official: true,
  meta: { title: { zh: "锻造工坊", en: "Forge" } },
  rows: [],
};

function createPageHarness(options = {}) {
  const navigation = createNavigation();
  const manager =
    options.manager === undefined
      ? createRemoteManager({
          bundles: options.bundles ?? [remoteBundle, switcherBundle, forgeBundle],
          livePlugins: options.livePlugins ?? [],
        })
      : options.manager;
  const harness = createHarness({
    registrations: options.registrations ?? [
      { options: { id: "plugins", label: () => "插件", order: 0 } },
      { options: { id: "schedules", label: () => "自动化任务", order: 10 } },
    ],
    tabs: options.tabs ?? [
      { options: { id: "connectors", order: 10, label: () => "连接器" } },
      { options: { id: "discover", order: 20, label: () => "发现" } },
    ],
    items: options.items ?? [
      { options: { id: "subagent", order: 10, label: () => "子代理" } },
      { options: { id: "web-search", order: 20, label: () => "网页搜索" } },
      { options: { id: "ui-cua", order: 50, label: () => "计算机使用" } },
    ],
    active: options.active ?? "zh",
    navigation: options.withNavigation === false ? undefined : navigation.api,
    pluginManager: manager,
    navStore: options.navStore ?? true,
    navInitial: options.navInitial,
    mainEntries: options.mainEntries,
  });
  return { ...harness, navigation };
}

function mountPage(harness, panel = panelOf()) {
  const mounted = harness.spec.mount(panel);
  const matcher = mounted.matchers[0];
  return {
    mounted,
    matcher,
    panel,
    view: (filter) => matcher.view(matcher.match(filter), panel),
  };
}

async function settleBundles(page, filter = "#") {
  page.view(filter).load();
  await flush();
}

test("empty query lists every local page at once and appends plugin pages when they arrive", async () => {
  const harness = createPageHarness();
  const page = mountPage(harness);
  const before = page.view("#");
  assert.deepEqual(
    before.rows.map((row) => row.key),
    [
      "p:plugins",
      "p:schedules",
      "t:connectors",
      "t:discover",
      "i:subagent",
      "i:web-search",
      "i:ui-cua",
    ],
    "main panels, contributed tabs and official items are ready before the remote read",
  );
  assert.equal(before.count, "countPanels:7");
  assert.equal(before.note, null);

  before.load();
  await flush();
  const view = page.view("#");
  assert.deepEqual(
    view.rows.map((row) => row.key),
    [
      "p:plugins",
      "p:schedules",
      "t:connectors",
      "t:discover",
      "i:subagent",
      "i:web-search",
      "i:ui-cua",
      "b:@deepseek-ai/dsh-experimental-forge-bundle",
      "b:dsh-quick-switcher",
      "b:dsh-remote-web",
    ],
    "plugin detail pages follow the local groups in package order",
  );
  assert.equal(view.placeholder, "placeholderPanels");
  assert.equal(view.listLabel, "listLabelPanels");
  assert.equal(view.count, "countPanels:10");
  assert.deepEqual(view.rows[0].meta, [{ text: "plugins", className: "dqs-panel-id" }]);
  assert.equal(view.rows[1].title, "自动化任务");
  assert.equal(view.rows[0].badge, undefined);
  assert.equal(view.note, null);
  assert.deepEqual(
    page.view("#   ").rows.map((row) => row.key),
    view.rows.map((row) => row.key),
    "whitespace after the trigger keeps the same full default list",
  );
});

test("typing searches tabs, official items and plugin pages by their own fields", async () => {
  const harness = createPageHarness();
  const page = mountPage(harness);
  await settleBundles(page);
  assert.equal(harness.manager.calls.bundles, 1);
  assert.equal(harness.manager.calls.plugins, 1);

  assert.deepEqual(
    page.view("#插件").rows.map((row) => row.key),
    ["p:plugins"],
    "the parent label never unfolds its children",
  );

  const tabById = page.view("#connectors");
  assert.deepEqual(tabById.rows.map((row) => row.key), ["t:connectors"]);
  assert.equal(tabById.rows[0].title, "连接器");
  assert.deepEqual(tabById.rows[0].meta, [{ text: "插件 › connectors", className: "dqs-panel-id" }]);
  assert.equal(tabById.rows[0].positions.size, 0);

  const tabByLabel = page.view("#连接器");
  assert.deepEqual(tabByLabel.rows.map((row) => row.key), ["t:connectors"]);
  assert.ok(tabByLabel.rows[0].positions.size > 0);

  const itemById = page.view("#web-search");
  assert.deepEqual(itemById.rows.map((row) => row.key), ["i:web-search"]);
  assert.equal(itemById.rows[0].title, "网页搜索");
  assert.equal(itemById.rows[0].meta[0].text, "插件 › web-search");

  const itemByLabel = page.view("#子代理");
  assert.deepEqual(itemByLabel.rows.map((row) => row.key), ["i:subagent"]);
  assert.ok(itemByLabel.rows[0].positions.size > 0);

  const bundleByTitle = page.view("#远程");
  assert.deepEqual(bundleByTitle.rows.map((row) => row.key), ["b:dsh-remote-web"]);
  assert.equal(bundleByTitle.rows[0].title, "远程访问");
  assert.deepEqual(bundleByTitle.rows[0].meta, [
    { text: "插件 › dsh-remote-web", className: "dqs-panel-id" },
  ]);
  assert.ok(bundleByTitle.rows[0].positions.size > 0);

  const bundleByPackage = page.view("#dsh-remote-web");
  assert.deepEqual(bundleByPackage.rows.map((row) => row.key), ["b:dsh-remote-web"]);
  assert.equal(bundleByPackage.rows[0].positions.size, 0);

  const officialByTitle = page.view("#锻造");
  assert.deepEqual(officialByTitle.rows.map((row) => row.key), [
    "b:@deepseek-ai/dsh-experimental-forge-bundle",
  ]);
  assert.equal(officialByTitle.rows[0].meta[0].text, "插件 › @deepseek-ai/dsh-experimental-forge-bundle");
});

test("bundle rows arrive after the local pages and keep the highlighted row", async () => {
  const harness = createPageHarness({
    registrations: [
      { options: { id: "plugins", label: () => "插件", order: 0 } },
      { options: { id: "automation", label: () => "自动化任务", order: 10 } },
    ],
  });
  const page = mountPage(harness);
  const state = page.matcher.match("#remote");
  const before = page.matcher.view(state, page.panel);
  assert.deepEqual(before.rows, []);
  assert.equal(before.note, null, "loading is silent");

  before.load();
  await flush();
  assert.equal(page.panel.notifications, 1);
  const after = page.matcher.view(state, page.panel);
  assert.deepEqual(after.rows.map((row) => row.key), ["b:dsh-remote-web"]);
  assert.equal(after.rows[0].title, "远程访问");
});

test("title hits outrank id or package hits and score ties keep the hierarchy", async () => {
  const equalTitles = createPageHarness({
    registrations: [
      { options: { id: "plugins", label: () => "插件", order: 0 } },
      { options: { id: "other", label: () => "Remote", order: 20 } },
    ],
    tabs: [{ options: { id: "tab", order: 10, label: () => "Remote" } }],
    items: [{ options: { id: "item", order: 10, label: () => "Remote" } }],
    bundles: [{ ...remoteBundle, meta: { title: "Remote" } }],
  });
  const equalPage = mountPage(equalTitles);
  await settleBundles(equalPage);
  assert.deepEqual(
    equalPage.view("#remote").rows.map((row) => row.key),
    ["p:other", "t:tab", "i:item", "b:dsh-remote-web"],
  );

  const scored = createPageHarness({
    tabs: [{ options: { id: "subagent-helper", order: 10, label: () => "子代理助手" } }],
    items: [{ options: { id: "subagent", order: 10, label: () => "子代理" } }],
    bundles: [{ ...switcherBundle, name: "sub-helper", meta: { title: "Sub Helper" } }],
  });
  const scoredPage = mountPage(scored);
  await settleBundles(scoredPage);
  const view = scoredPage.view("#sub");
  assert.equal(view.rows[0].key, "b:sub-helper", "a title hit leads a weaker id hit");
  const titleHit = view.rows.findIndex((row) => row.key === "t:subagent-helper");
  const idHit = view.rows.findIndex((row) => row.key === "i:subagent");
  assert.ok(titleHit >= 0 && idHit >= 0 && titleHit < idHit);
});

test("a failed plugin list hides only plugin pages and explains why", async () => {
  const harness = createPageHarness();
  harness.manager.failBundles = true;
  const page = mountPage(harness);
  const view = page.view("#remote");
  view.load();
  await flush();
  assert.equal(page.panel.notifications, 1);

  const failed = page.view("#remote");
  assert.deepEqual(failed.rows, []);
  assert.equal(failed.note, "bundleListUnavailable");
  assert.deepEqual(page.view("#插件").rows.map((row) => row.key), ["p:plugins"]);
  assert.deepEqual(page.view("#connectors").rows.map((row) => row.key), ["t:connectors"]);
  assert.deepEqual(page.view("#subagent").rows.map((row) => row.key), ["i:subagent"]);

  harness.manager.failBundles = false;
  harness.manager.failPlugins = true;
  harness.emitRemote("plugin-manager/changed");
  await settleBundles(page);
  assert.equal(page.view("#remote").note, "bundleListUnavailable");
});

test("a missing remote explains the failure after a load attempt", async () => {
  const harness = createPageHarness({ manager: null });
  const page = mountPage(harness);
  const before = page.view("#remote");
  before.load();
  await flush();
  const after = page.view("#remote");
  assert.equal(after.note, "bundleListUnavailable");
  assert.deepEqual(after.rows, []);
  assert.deepEqual(page.view("#connectors").rows.map((row) => row.key), ["t:connectors"]);
});

test("without pluginNavigation or its store the dependent rows are not offered", async () => {
  const noNavigation = createPageHarness({ withNavigation: false });
  const page = mountPage(noNavigation);
  assert.deepEqual(page.view("#").rows.map((row) => row.key), ["p:plugins", "p:schedules"]);
  assert.deepEqual(page.view("#connectors").rows, []);
  assert.deepEqual(page.view("#subagent").rows, []);
  await settleBundles(page);
  assert.equal(noNavigation.manager.calls.bundles, 0);

  const noStore = createPageHarness({ navStore: false, mainEntries: [] });
  const storeless = mountPage(noStore);
  assert.deepEqual(storeless.view("#connectors").rows, []);
  assert.deepEqual(storeless.view("#subagent").rows, []);
  await settleBundles(storeless);
  assert.deepEqual(storeless.view("#remote").rows.map((row) => row.key), ["b:dsh-remote-web"]);
});

test("each open reads the plugin list again and change events invalidate the reading", async () => {
  const harness = createPageHarness();
  const first = mountPage(harness);
  await settleBundles(first);
  assert.equal(harness.manager.calls.bundles, 1);
  await settleBundles(first);
  assert.equal(harness.manager.calls.bundles, 1, "one reading serves one open panel");

  const second = mountPage(harness);
  await settleBundles(second);
  assert.equal(harness.manager.calls.bundles, 2);

  const notifications = second.panel.notifications;
  harness.emitRemote("plugin-manager/changed");
  assert.ok(second.panel.notifications > notifications);
  assert.equal(second.view("#remote").rows.length, 0, "a changed plugin list is stale at once");
  await settleBundles(second);
  assert.equal(harness.manager.calls.bundles, 3);
  assert.deepEqual(second.view("#remote").rows.map((row) => row.key), ["b:dsh-remote-web"]);

  harness.emitConnection();
  assert.equal(second.view("#remote").rows.length, 0);
  await settleBundles(second);
  assert.equal(harness.manager.calls.bundles, 4);

  second.mounted.dispose();
  first.mounted.dispose();
  harness.emitRemote("plugin-manager/changed");
  harness.emitConnection();
  assert.equal(harness.manager.calls.bundles, 4, "disposed panels stop refreshing");
});

test("a registration or a locale switch refreshes an open list", async () => {
  const harness = createPageHarness();
  const page = mountPage(harness);
  await settleBundles(page);
  const notifications = page.panel.notifications;

  harness.setSlot("plugins.tab", [
    { options: { id: "connectors", order: 10, label: () => "连接器" } },
  ]);
  assert.ok(page.panel.notifications > notifications);
  assert.deepEqual(
    page.view("#discover").rows,
    [],
  );

  harness.setRegistrations([{ options: { id: "plugins", label: { zh: "插件", en: "Plugins" } } }]);
  harness.setLocale("en");
  assert.equal(page.view("#").rows[0].title, "Plugins");
  assert.equal(page.view("#remote").rows[0].title, "Remote Access");
  assert.equal(page.view("#remote").rows[0].meta[0].text, "Plugins › dsh-remote-web");
});

test("current badge follows the exact Plugins page the navigation store reports", async () => {
  const harness = createPageHarness();
  const page = mountPage(harness, panelOf({ activePanelId: "plugins" }));
  await settleBundles(page);
  const badgeOf = (filter, key) => page.view(filter).rows.find((row) => row.key === key)?.badge;

  assert.equal(badgeOf("#", "p:plugins"), "current");
  assert.equal(badgeOf("#connectors", "t:connectors"), undefined);

  harness.nav.instance.setState({ view: { kind: "list" }, tab: "connectors" });
  assert.equal(badgeOf("#connectors", "t:connectors"), "current");
  assert.equal(badgeOf("#插件", "p:plugins"), undefined);

  harness.nav.instance.setState({
    view: { kind: "tabPage", tab: "connectors", page: "new" },
    tab: "connectors",
  });
  assert.equal(badgeOf("#connectors", "t:connectors"), undefined);
  assert.equal(badgeOf("#插件", "p:plugins"), undefined);

  harness.nav.instance.setState({ view: { kind: "package", name: "dsh-remote-web" }, tab: "installed" });
  assert.equal(badgeOf("#remote", "b:dsh-remote-web"), "current");
  assert.equal(badgeOf("#插件", "p:plugins"), undefined);

  harness.nav.instance.setState({
    view: { kind: "row", name: "dsh-remote-web", rowId: "client" },
    tab: "installed",
  });
  assert.equal(badgeOf("#remote", "b:dsh-remote-web"), "current");

  harness.nav.instance.setState({ view: { kind: "item", id: "subagent" }, tab: "installed" });
  assert.equal(badgeOf("#subagent", "i:subagent"), "current");

  harness.nav.instance.setState({ view: { kind: "more" }, tab: "installed" });
  assert.equal(badgeOf("#插件", "p:plugins"), "current");

  harness.nav.instance.setState({
    view: { kind: "package", name: "@deepseek-ai/dsh-experimental-forge-bundle" },
    tab: "installed",
  });
  assert.equal(
    badgeOf("#锻造", "b:@deepseek-ai/dsh-experimental-forge-bundle"),
    "current",
  );

  page.panel.activePanelId = "schedules";
  assert.equal(badgeOf("#自动化", "p:schedules"), "current");
  assert.equal(badgeOf("#remote", "b:dsh-remote-web"), undefined);
  assert.equal(badgeOf("#插件", "p:plugins"), undefined);
});

test("an unlisted official bundle page or a missing navigation snapshot highlights nothing inside Plugins", async () => {
  const harness = createPageHarness();
  const page = mountPage(harness, panelOf({ activePanelId: "plugins" }));
  await settleBundles(page);

  harness.nav.instance.setState({
    view: { kind: "package", name: "@deepseek-ai/dsh-experimental-tool-worktree" },
    tab: "installed",
  });
  assert.deepEqual(page.view("#worktree").rows, []);
  assert.equal(page.view("#插件").rows[0].badge, undefined);

  const storeless = createPageHarness({ navStore: false, mainEntries: [] });
  const storelessPage = mountPage(storeless, panelOf({ activePanelId: "plugins" }));
  assert.equal(storelessPage.view("#").rows[0].badge, "current");

  const mutable = createPageHarness();
  const mutablePage = mountPage(mutable, panelOf({ activePanelId: "plugins" }));
  mutable.nav.instance.getSnapshot = () => undefined;
  assert.equal(mutablePage.view("#").rows[0].badge, "current");
});

test("opening each page kind uses its DSH entry and closes without restoring focus", async () => {
  const harness = createPageHarness();
  const page = mountPage(harness);
  await settleBundles(page);

  page.view("#remote").rows[0].run();
  assert.deepEqual(harness.navigation.calls, [["openBundle", "dsh-remote-web"]]);
  assert.deepEqual(page.panel.closed, { restoreFocus: false });

  harness.navigation.calls.length = 0;
  page.panel.closed = undefined;
  page.view("#subagent").rows[0].run();
  assert.deepEqual(harness.navigation.calls, [["openItem", "subagent"]]);
  assert.deepEqual(page.panel.closed, { restoreFocus: false });

  harness.navigation.calls.length = 0;
  page.panel.closed = undefined;
  page.view("#connectors").rows[0].run();
  assert.deepEqual(harness.navigation.calls, [["openList"]]);
  assert.deepEqual(harness.nav.calls, [["setTab", "connectors"]]);
  assert.deepEqual(page.panel.closed, { restoreFocus: false });

  harness.navigation.calls.length = 0;
  page.panel.closed = undefined;
  page.view("#自动化").rows[0].run();
  assert.deepEqual(harness.selected, ["schedules"]);
  assert.deepEqual(harness.navigation.calls, []);
  assert.deepEqual(page.panel.closed, { restoreFocus: false });
});

test("the current row only closes and failed sub-page opens keep the overlay with an error", async () => {
  const harness = createPageHarness();
  const page = mountPage(harness, panelOf({ activePanelId: "plugins" }));
  await settleBundles(page);
  harness.nav.instance.setState({ view: { kind: "package", name: "dsh-remote-web" }, tab: "installed" });
  const current = page.view("#remote").rows[0];
  assert.equal(current.badge, "current");
  current.run();
  assert.equal(page.panel.closed, true);
  assert.deepEqual(harness.navigation.calls, []);

  harness.navigation.api.openBundle = () => {
    throw new Error("gone");
  };
  const failed = mountPage(harness);
  await settleBundles(failed);
  failed.view("#remote").rows[0].run();
  assert.equal(failed.panel.error, "panelOpenFailed");
  assert.equal(failed.panel.closed, undefined);

  harness.nav.instance.actions.setTab = undefined;
  const noTabStore = mountPage(harness);
  assert.deepEqual(noTabStore.view("#connectors").rows, []);
  assert.deepEqual(noTabStore.view("#subagent").rows, []);
});

test("empty deployment and empty filter read differently", () => {
  const harness = createHarness();
  const panel = panelOf();
  const matcher = harness.spec.mount(panel).matchers[0];
  assert.equal(matcher.view(matcher.match("#"), panel).emptyText, "emptyPanels");

  const withOne = createHarness({
    registrations: [{ options: { id: "plugins", label: "Plugins", order: 1 } }],
  });
  const onePanel = panelOf();
  const oneMatcher = withOne.spec.mount(onePanel).matchers[0];
  assert.equal(oneMatcher.view(oneMatcher.match("#zzz"), onePanel).emptyText, "emptyPanelMatches");
});

test("panel search highlights the label and only matches the id second", () => {
  const harness = createHarness({
    registrations: [
      { options: { id: "plugins", label: "插件", order: 0 } },
      { options: { id: "schedule", label: "自动化任务", order: 1 } },
    ],
  });
  const panel = panelOf();
  const matcher = harness.spec.mount(panel).matchers[0];
  const byLabel = matcher.view(matcher.match("#插件"), panel);
  assert.deepEqual(
    byLabel.rows.map((row) => row.key),
    ["p:plugins"],
  );
  assert.ok(byLabel.rows[0].positions.size > 0);
  const byId = matcher.view(matcher.match("#sched"), panel);
  assert.deepEqual(
    byId.rows.map((row) => row.key),
    ["p:schedule"],
  );
  assert.equal(byId.rows[0].positions.size, 0);
});

test("a failed main-panel selection keeps the overlay and reports the error", () => {
  const harness = createHarness({
    registrations: [{ options: { id: "plugins", label: "Plugins", order: 1 } }],
  });
  harness.api.services.layout.selectPanel = () => {
    throw new Error("gone");
  };
  const panel = panelOf();
  const matcher = harness.spec.mount(panel).matchers[0];
  const view = matcher.view(matcher.match("#"), panel);
  view.rows[0].run();
  assert.equal(panel.error, "panelOpenFailed");
  assert.equal(panel.closed, undefined);
});
