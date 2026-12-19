import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createTranslator } from "../src/core/i18n.js";
import { en as coreEn, zh as coreZh } from "../src/core/i18n-keys.js";
import { STYLE as PANEL_STYLE } from "../src/core/panel/styles.js";
import { createRegistry } from "../src/core/registry.js";
import { createSettingsStore } from "../src/core/settings/store.js";
import { buildSettingsModel } from "../src/core/settings/model.js";
import { createSharedStores } from "../src/core/shared-store.js";

/**
 * Load the real client manifest with a React stub.
 *
 * The three UI-bearing modules import React, which node --test cannot resolve
 * and the project deliberately keeps out of devDependencies. esbuild is already
 * the build tool, so the test bundles the manifest once with the stub and
 * imports the result from a temporary directory. The DSH primitives are stubbed
 * for the same reason: the host provides them at runtime, and a detail view
 * only needs their type identity to place an element.
 */
async function loadClientModules() {
  const entry = fileURLToPath(new URL("../src/modules/client-manifest.js", import.meta.url));
  const stub = fileURLToPath(new URL("./react-stub.js", import.meta.url));
  const primitives = fileURLToPath(new URL("./primitives-stub.js", import.meta.url));
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
    plugins: [
      {
        name: "dsh-stubs",
        setup(builder) {
          builder.onResolve({ filter: /^react$/ }, () => ({ path: stub }));
          builder.onResolve(
            { filter: /^@deepseek-ai\/dsh-client-ui-primitives$/ },
            () => ({ path: primitives }),
          );
        },
      },
    ],
  });
  const directory = await mkdtemp(join(tmpdir(), "dqs-contract-"));
  const file = join(directory, "client-manifest.mjs");
  try {
    await writeFile(file, result.outputFiles[0].text, "utf8");
    return (await import(pathToFileURL(file).href)).clientModules;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function createHarness() {
  const calls = { commands: [], slots: [] };
  const active = { active: "zh" };
  const shared = createSharedStores();
  const translator = createTranslator({
    locale: { getSnapshot: () => active, subscribe: () => () => {} },
    dictionaries: { zh: coreZh, en: coreEn },
  });
  const settings = createSettingsStore({ eventTarget: null });
  const catalog = { getSnapshot: () => [], subscribe: () => () => {} };
  const config = { getSnapshot: () => ({ status: "ready" }), subscribe: () => () => {} };
  const services = {
    slots: { entriesOfSlot: () => [], subscribe: () => () => {} },
    locale: { getSnapshot: () => active, subscribe: () => () => {} },
    shortcuts: { catalog, config, registry: { commands: new Map() } },
    sessions: { binding: () => undefined },
    uiWorkspace: {
      openSession: () => true,
      startSession: () => true,
      unarchiveSession: () => true,
    },
    layout: { selectPanel: () => {} },
  };

  let registry = null;
  const panelApi = {
    open() {},
    close() {},
    toggle() {},
    isOpen: () => false,
    getState: () => ({ open: false, seed: "", generation: 0, mode: null, query: "" }),
    subscribe: () => () => {},
    list: () => registry.list(),
  };

  registry = createRegistry({
    t: (moduleId, key, params) => translator.t(moduleId, key, params),
    settings: {
      declare: (moduleId, spec) => settings.declare(moduleId, spec),
      scope: (moduleId) => settings.scope(moduleId),
    },
    locale: { add: (moduleId, dictionaries) => translator.add(moduleId, dictionaries) },
    commands: {
      add: (moduleId, list) => {
        calls.commands.push({ moduleId, list });
        return () => {};
      },
    },
    slots: {
      add: (moduleId, list) => {
        calls.slots.push({ moduleId, list });
        return () => {};
      },
    },
    services,
    get: () => undefined,
    panel: panelApi,
    isModuleEnabled: () => true,
    shared,
    findLabel: (language, moduleId, key) => translator.findIn(language, moduleId, key),
    effect: (callback) => {
      const dispose = callback();
      return typeof dispose === "function" ? dispose : () => {};
    },
    log: { info() {}, warn() {}, error() {} },
  });

  return { registry, calls, settings, services, translator, shared };
}

function panelOf(services) {
  return {
    currentSessionId: "s1",
    activePanelId: null,
    pending: null,
    now: Date.now(),
    query: "",
    t: (key) => key,
    services,
    get: () => undefined,
    close() {},
    setQuery() {},
    focusInput() {},
    notify() {},
    setNotice() {},
    setError() {},
    previousFocus: null,
  };
}

test("the real client manifest registers every module and its contributions", async () => {
  const modules = await loadClientModules();
  assert.equal(modules.length, 10);

  const harness = createHarness();
  for (const definition of modules) {
    harness.registry.register(definition);
  }

  assert.deepEqual(
    harness.registry.modules().map((module) => module.id),
    [
      "sessions",
      "archive",
      "workspaces",
      "workspace-path",
      "commands",
      "panels",
      "files",
      "history",
      "ask",
      "ask-global",
    ],
  );
  assert.deepEqual(
    harness.registry.modules().map((module) => module.order),
    [10, 15, 20, 25, 30, 40, 50, 60, 70, 75],
  );
  assert.deepEqual(
    harness.registry.settingsGroups().map((entry) => entry.moduleId),
    ["sessions", "workspaces", "files", "ask"],
  );
  assert.equal(harness.registry.viewsOf("ask").moduleId, "ask");
  assert.equal(typeof harness.registry.viewsOf("ask").renderer.content, "function");
  assert.equal(typeof harness.registry.viewsOf("ask").renderer.footer, "function");

  const commands = harness.calls.commands.flatMap((entry) =>
    entry.list.map((command) => command.id),
  );
  assert.deepEqual(commands, [
    "quickSwitcher.mode.sessions",
    "quickSwitcher.mode.archive",
    "quickSwitcher.mode.workspaces",
    "quickSwitcher.mode.workspace-path",
    "quickSwitcher.mode.commands",
    "quickSwitcher.mode.panels",
    "quickSwitcher.mode.files",
    "quickSwitcher.mode.history",
    "quickSwitcher.mode.ask",
    "quickSwitcher.mode.ask-global",
  ]);

  // Every built-in module is reachable directly. A new module that forgets its
  // entry fails here instead of silently missing a shortcut.
  assert.deepEqual(
    harness.registry.modules().map((module) => [module.id, module.entry?.seed ?? null]),
    [
      ["sessions", ""],
      ["archive", "~"],
      ["workspaces", "+"],
      ["workspace-path", "="],
      ["commands", ">"],
      ["panels", "#"],
      ["files", "@"],
      ["history", "!"],
      ["ask", "?"],
      ["ask-global", "??"],
    ],
  );
  assert.deepEqual(
    harness.registry
      .modules()
      .filter((module) => module.dependencies.length > 0)
      .map((module) => [module.id, module.dependencies]),
    [
      ["archive", ["sessions"]],
      ["workspaces", ["sessions"]],
      ["ask-global", ["ask"]],
    ],
  );
  for (const module of harness.registry.modules()) {
    assert.equal(typeof module.descriptionKey, "string", `description for ${module.id}`);
  }

  const slots = harness.calls.slots.flatMap((entry) =>
    entry.list.map((slot) => slot.id),
  );
  assert.deepEqual(slots, [
    "dsh-quick-switcher-sessions",
    "dsh-quick-switcher-history",
    "dsh-quick-switcher-ask-global-origins",
  ]);

  const panel = panelOf(harness.services);
  const mounted = harness.registry.mount(panel);
  const claims = [
    ["", "sessions"],
    [">", "commands"],
    ["!", "history"],
    ["@", "files"],
    ["#", "panels"],
    ["+", "workspaces"],
    ["=", "workspace-path"],
    ["=C:\\Users\\ASUS1\\projects", "workspace-path"],
    ["？", "ask"],
    ["﹖", "ask"],
    ["︖", "ask"],
    ["??", "ask-global"],
    ["？？", "ask-global"],
    ["?？", "ask-global"],
    ["？？?", "ask-global"],
    ["??why", "ask-global"],
    ["??why?", "ask-global"],
    ["why?", "ask-suffix"],
    ["why？", "ask-suffix"],
    ["why﹖", "ask-suffix"],
    ["why︖", "ask-suffix"],
    ["@why?", "files"],
    ["!why?", "history"],
    [">why?", "commands"],
    ["#why?", "panels"],
    ["+why?", "workspaces"],
    ["=why?", "workspace-path"],
    ["~", "archive"],
    ["～", "archive"],
    ["~why?", "archive"],
    ["～why?", "archive"],
    ["?why?", "ask"],
    ["why??", "ask-suffix"],
  ];
  for (const [query, matcherId] of claims) {
    assert.equal(mounted.resolve(query).matcherId, matcherId, `query ${JSON.stringify(query)}`);
  }
  // The compatible mark is stripped at either end: the question text reaches
  // the view, and the row is the ask row rather than a filter.
  assert.equal(mounted.resolve("？问题").view.rows[0].key, "a:q");
  const suffixed = mounted.resolve("问题？");
  assert.equal(suffixed.matcherId, "ask-suffix");
  assert.equal(suffixed.mode, "ask");
  assert.equal(suffixed.view.rows[0].key, "a:q");
  assert.equal(mounted.resolve("?why?").mode, "ask");
  assert.equal(mounted.resolve("??why?").mode, "ask-global");
  assert.equal(mounted.resolve("why??").matcherId, "ask-suffix");
  for (const module of harness.registry.modules()) {
    if (module.entry === null) continue;
    const expected = module.entry.mode ?? module.id;
    const resolved = mounted.resolve(module.entry.seed);
    assert.equal(resolved.matcherId, expected, `entry of ${module.id} reaches its own mode`);
    assert.equal(resolved.mode, expected, `entry of ${module.id} publishes its own mode`);
  }
  const sessionsCommand = harness.calls.commands
    .flatMap((entry) => entry.list)
    .find((command) => command.id === "quickSwitcher.mode.sessions");
  assert.ok(sessionsCommand.aliases.includes("会话列表"));
  assert.ok(sessionsCommand.aliases.includes("Session list"));
  for (const moved of [
    ".dqs-workspace ",
    ".dqs-workspace-path",
    ".dqs-time-compact",
    ".dqs-session-id",
    ".dqs-file-row",
    ".dqs-file-main",
    ".dqs-file-location",
    ".dqs-command-aliases",
    ".dqs-panel-id",
    ".dqs-create-label",
  ]) {
    assert.ok(!PANEL_STYLE.includes(moved), `core panel style still owns ${moved}`);
  }
  for (const generic of [
    ".dqs-ellipsis",
    ".dqs-time {",
    ".dqs-create-main",
    ".dqs-create-icon",
    ".dqs-keycap",
    ".dqs-sr-only",
  ]) {
    assert.ok(PANEL_STYLE.includes(generic), `core panel style lost generic ${generic}`);
  }
  const styleOwners = {
    sessions: ".dqs-session-id {",
    commands: ".dqs-command-aliases {",
    panels: ".dqs-panel-id {",
    files: ".dqs-file-row {",
    "ask-global": ".dqs-ask-records-workspace {",
  };
  assert.equal(mounted.providers().length, 0);
  const styles = mounted.styles();
  assert.deepEqual(
    styles.map((entry) => entry.moduleId),
    Object.keys(styleOwners),
  );
  for (const entry of styles) {
    assert.ok(entry.css.includes(styleOwners[entry.moduleId]), entry.moduleId);
  }
  const ask = mounted.contentFor("ask");
  assert.equal(typeof ask.instance.store.find, "function");
  assert.equal(typeof ask.instance.ui.getSnapshot, "function");
  assert.equal(typeof ask.instance.actions.copy, "function");
  const runtimeStore = harness.shared.store("ask-runtime");
  const runtime = runtimeStore.getSnapshot();
  assert.equal(typeof runtime.store.find, "function");
  assert.equal(typeof runtime.openRecord, "function");
  assert.equal(harness.registry.setEnabled("ask", false), true);
  mounted.sync();
  assert.equal(runtimeStore.getSnapshot(), null);
  const unavailable = mounted.resolve("??why");
  assert.equal(unavailable.matcherId, "ask-global");
  assert.equal(
    unavailable.view.emptyText,
    harness.translator.t("ask-global", "askRecordsModuleOff"),
  );
  assert.equal(harness.registry.setEnabled("ask", true), true);
  mounted.sync();
  assert.equal(typeof runtimeStore.getSnapshot().openRecord, "function");
  assert.equal(harness.registry.setEnabled("ask-global", false), true);
  mounted.sync();
  const fallback = mounted.resolve("??why");
  assert.equal(fallback.matcherId, "ask");
  assert.equal(fallback.mode, "ask");
  assert.equal(harness.registry.setEnabled("ask-global", true), true);
  mounted.sync();

  const buildModel = () =>
    buildSettingsModel({
      registry: harness.registry,
      settings: harness.settings,
      t: (key, params) => harness.translator.t(null, key, params),
      tModule: (moduleId, key, params) => harness.translator.t(moduleId, key, params),
    });
  const model = buildModel();
  assert.equal(model.modules.length, 10);
  assert.equal(model.general.defaultMode.value, "sessions");
  assert.equal(model.general.defaultMode.options.length, 10);
  assert.equal(model.general.defaultMode.warning, null);
  assert.deepEqual(
    model.groups.map((entry) => [entry.moduleId, entry.isEnabled]),
    [
      ["sessions", true],
      ["workspaces", true],
      ["files", true],
      ["ask", true],
    ],
  );
  assert.deepEqual(
    model.modules.find((module) => module.id === "workspaces").warnings,
    [],
  );
  assert.deepEqual(
    model.modules.find((module) => module.id === "ask-global").warnings,
    [],
  );

  assert.equal(harness.registry.setEnabled("sessions", false), true);
  const switchedOff = buildModel();
  assert.equal(
    switchedOff.modules.find((module) => module.id === "sessions").isEnabled,
    false,
  );
  const workspaceWarnings = switchedOff.modules.find(
    (module) => module.id === "workspaces",
  ).warnings;
  assert.equal(workspaceWarnings.length, 1);
  assert.match(workspaceWarnings[0], /会话/u);
  assert.equal(
    switchedOff.general.defaultMode.warning,
    harness.translator.t(null, "settingsDefaultModeOff"),
  );
  assert.equal(harness.registry.setEnabled("sessions", true), true);
  assert.equal(harness.registry.setEnabled("ask", false), true);
  const askWarnings = buildModel().modules.find(
    (module) => module.id === "ask-global",
  ).warnings;
  assert.equal(askWarnings.length, 1);
  assert.match(askWarnings[0], /侧问/u);
  assert.equal(harness.registry.setEnabled("ask", true), true);

  mounted.dispose();
  assert.equal(runtimeStore.getSnapshot(), null);
  harness.registry.disposeAll();
});
