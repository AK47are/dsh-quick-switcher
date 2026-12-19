/* Pages module: "#" lists main panels and, once filtering, Plugins sub-pages. */

import { defineModule, prefixMatcher } from "../../core/module.js";
import { filterEntries } from "../../core/lib/search.js";
import { locale } from "./locale.js";
import {
  ITEM_SLOT,
  MAIN_SLOT,
  PANEL_SLOT,
  PLUGIN_PANEL_ID,
  TAB_SLOT,
  collectBundleEntries,
  collectItemEntries,
  collectPanelEntries,
  collectTabEntries,
  createPanelStore,
} from "./logic.js";

/** Page-row modifiers owned by this module and injected while it is open. */
const STYLE = `
.dqs-panel-id {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary);
  text-overflow: ellipsis;
  white-space: nowrap;
}
`;

/** The complete navigation face DSH exposes to other client plugins. */
function hasPluginNavigation(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value.openList === "function" &&
    typeof value.openItem === "function" &&
    typeof value.openBundle === "function"
  );
}

/**
 * Whether one entry is the page the Plugins panel is showing right now.
 *
 * A main panel answers from `activePanelId`. Inside Plugins the page keeps its
 * own navigation store: the built-in Installed list and the experimental More
 * list belong to the Plugins row, a contributed tab highlights that tab, and a
 * bundle page or row page highlights the bundle's row. Pages the switcher does
 * not list (a tab's own next page, an unlisted official bundle) highlight
 * nothing so Enter never claims to reopen the current page.
 */
function isCurrentPage(entry, activePanelId, surface, navigation) {
  if (entry.kind === "panel") {
    if (entry.id !== activePanelId) return false;
    if (entry.id !== PLUGIN_PANEL_ID || surface.instance === undefined) return true;
    if (navigation === null || typeof navigation !== "object") return true;
    const view = navigation.view;
    if (view === null || typeof view !== "object") return true;
    return (view.kind === "list" && navigation.tab === "installed") || view.kind === "more";
  }
  if (activePanelId !== PLUGIN_PANEL_ID) return false;
  if (navigation === null || typeof navigation !== "object") return false;
  const view = navigation.view;
  if (view === null || typeof view !== "object") return false;
  if (entry.kind === "tab") return view.kind === "list" && navigation.tab === entry.id;
  if (entry.kind === "item") return view.kind === "item" && view.id === entry.id;
  if (entry.kind === "bundle") {
    return (view.kind === "package" || view.kind === "row") && view.name === entry.id;
  }
  return false;
}

export default defineModule("panels", (api) => {
  function activeLocaleOf() {
    try {
      return api.services.locale?.getSnapshot?.()?.active ?? "";
    } catch {
      return "";
    }
  }

  function readSlot(name) {
    try {
      return api.services.slots.entriesOfSlot(name) ?? [];
    } catch {
      // An unreadable slot only costs the pages it contributes; every other
      // module must keep working, so this stays a silent empty list.
      return [];
    }
  }

  function evaluateCatalog() {
    const activeLocale = activeLocaleOf();
    const panels = collectPanelEntries(readSlot(PANEL_SLOT), activeLocale);
    const pluginsPanel = panels.find((entry) => entry.id === PLUGIN_PANEL_ID);
    const parentTitle =
      pluginsPanel !== undefined && pluginsPanel.title !== PLUGIN_PANEL_ID
        ? pluginsPanel.title
        : api.t("pluginsParentTitle");
    const tabs = collectTabEntries(readSlot(TAB_SLOT), parentTitle, activeLocale);
    const items = collectItemEntries(readSlot(ITEM_SLOT), parentTitle, activeLocale);
    return [...panels, ...tabs, ...items];
  }

  const store = createPanelStore(evaluateCatalog);
  store.refresh();

  // Registrations arrive after this module on a normal start, the Plugins page
  // may come and go with its access grant, and labels follow the locale. Each
  // event rebuilds the catalog; a missing subscription leaves the list on its
  // last known entries instead of taking the whole switcher down.
  for (const slot of [PANEL_SLOT, TAB_SLOT, ITEM_SLOT, MAIN_SLOT]) {
    api.effect(() => {
      try {
        return api.services.slots.subscribe(slot, () => store.refresh());
      } catch {
        return () => {};
      }
    }, `quick-switcher: page registrations (${slot})`);
  }
  api.effect(() => {
    try {
      return api.services.locale.subscribe(() => store.refresh());
    } catch {
      return () => {};
    }
  }, "quick-switcher: page labels");

  // The Plugins page hands its navigation store to the renderer on the `main`
  // entry. Keep the one instance created from that handle: the store actions
  // drive the same singleton the page reads, and current-state tracking must
  // subscribe to that instance rather than to a fresh copy.
  let instanceHandle = null;
  let instanceValue;
  function pluginNavigationInstance() {
    const entry = readSlot(MAIN_SLOT).find(
      (item) => (item?.options?.key ?? item?.key) === PLUGIN_PANEL_ID,
    );
    let handle = entry?.store ?? entry?.options?.store;
    if (typeof handle === "function") {
      try {
        handle = handle();
      } catch {
        return undefined;
      }
    }
    if (handle === null || handle === undefined || typeof handle.create !== "function") {
      return undefined;
    }
    if (handle === instanceHandle) return instanceValue;
    try {
      instanceValue = handle.create();
      instanceHandle = handle;
      return instanceValue;
    } catch {
      return undefined;
    }
  }

  function pluginSurface() {
    const raw = api.get("pluginNavigation");
    const navigation = hasPluginNavigation(raw) ? raw : undefined;
    const instance = pluginNavigationInstance();
    const hasStore =
      instance !== undefined && typeof instance?.actions?.setTab === "function";
    return {
      navigation,
      instance,
      canDriveTabs: navigation !== undefined && hasStore,
    };
  }

  return {
    apiVersion: 1,
    order: 40,
    labelKey: "panelsTitle",
    descriptionKey: "panelsDescription",
    entry: { seed: "#" },
    locale,
    mount(panel) {
      let disposed = false;
      let requestVersion = 0;
      let bundles = { status: "idle", items: [], livePlugins: [] };
      let trackedInstance;
      let stopNavigation = null;
      const eventDisposers = [];

      function stopTrackingNavigation() {
        if (typeof stopNavigation === "function") stopNavigation();
        stopNavigation = null;
        trackedInstance = undefined;
      }

      function syncNavigationSubscription() {
        if (disposed) return;
        const instance = pluginNavigationInstance();
        if (instance !== undefined && instance === trackedInstance) return;
        stopTrackingNavigation();
        if (instance !== undefined && typeof instance.subscribe === "function") {
          try {
            trackedInstance = instance;
            stopNavigation = instance.subscribe(() => {
              if (!disposed) panel.notify();
            });
          } catch {
            stopTrackingNavigation();
          }
        }
      }

      function invalidateBundles() {
        if (disposed) return;
        requestVersion += 1;
        const shouldRefresh = bundles.status !== "idle";
        bundles = { status: "idle", items: [], livePlugins: [] };
        if (shouldRefresh) panel.notify();
      }

      function bindInvalidation() {
        const remote = api.get("remote");
        if (typeof remote?.$on === "function") {
          try {
            const stop = remote.$on("plugin-manager/changed", invalidateBundles);
            if (typeof stop === "function") eventDisposers.push(stop);
          } catch (error) {
            console.error("[dsh-quick-switcher] plugin change listener failed", error);
          }
        }
        const connection = api.get("connection");
        if (typeof connection?.generation?.subscribe === "function") {
          try {
            const stop = connection.generation.subscribe(invalidateBundles);
            if (typeof stop === "function") eventDisposers.push(stop);
          } catch (error) {
            console.error("[dsh-quick-switcher] connection listener failed", error);
          }
        }
      }

      function ensureBundles() {
        if (disposed) return;
        if (pluginSurface().navigation === undefined) return;
        if (bundles.status !== "idle") return;
        const manager = api.get("remote.pluginManager");
        if (
          manager === null ||
          manager === undefined ||
          typeof manager.listBundles !== "function"
        ) {
          bundles = { status: "error", items: [], livePlugins: [] };
          panel.notify();
          return;
        }
        const version = (requestVersion += 1);
        bundles = { status: "loading", items: [], livePlugins: [] };
        const readPlugins =
          typeof manager.listPlugins === "function"
            ? Promise.resolve().then(() => manager.listPlugins())
            : Promise.resolve({ ok: true, value: [] });
        Promise.all([
          Promise.resolve().then(() => manager.listBundles({})),
          readPlugins,
        ])
          .then(([bundleResult, pluginResult]) => {
            if (disposed || version !== requestVersion) return;
            if (bundleResult?.ok !== true || pluginResult?.ok !== true) {
              const failure =
                bundleResult?.ok !== true ? bundleResult?.error : pluginResult?.error;
              console.error("[dsh-quick-switcher] plugin list read failed", failure);
              bundles = { status: "error", items: [], livePlugins: [] };
              panel.notify();
              return;
            }
            bundles = {
              status: "ready",
              items: Array.isArray(bundleResult.value) ? bundleResult.value : [],
              livePlugins: Array.isArray(pluginResult.value) ? pluginResult.value : [],
            };
            panel.notify();
          })
          .catch((error) => {
            if (disposed || version !== requestVersion) return;
            console.error("[dsh-quick-switcher] plugin list read threw", error);
            bundles = { status: "error", items: [], livePlugins: [] };
            panel.notify();
          });
      }

      function openEntry(entry, context) {
        try {
          if (entry.kind === "panel") {
            api.services.layout.selectPanel(entry.id);
          } else {
            const surface = pluginSurface();
            const navigation = surface.navigation;
            if (navigation === undefined) {
              throw new Error("dsh-quick-switcher: pluginNavigation is unavailable");
            }
            if (entry.kind === "bundle") {
              navigation.openBundle(entry.id);
            } else if (entry.kind === "item") {
              if (!surface.canDriveTabs) {
                throw new Error("dsh-quick-switcher: the Plugins navigation store is unavailable");
              }
              navigation.openItem(entry.id);
            } else if (entry.kind === "tab") {
              if (!surface.canDriveTabs) {
                throw new Error("dsh-quick-switcher: the Plugins navigation store is unavailable");
              }
              navigation.openList();
              surface.instance.actions.setTab(entry.id);
            } else {
              throw new Error(`dsh-quick-switcher: unknown page kind ${String(entry.kind)}`);
            }
          }
          panel.close({ restoreFocus: false });
          return true;
        } catch (error) {
          console.error("[dsh-quick-switcher] page open failed", error);
          panel.setError(api.t("panelOpenFailed"));
          return false;
        }
      }

      function view(state, context = panel) {
        const filter = String(state?.filter ?? "");
        const snapshot = store.getSnapshot();
        const activeLocale = activeLocaleOf();
        const pluginsPanel = snapshot.find(
          (entry) => entry.kind === "panel" && entry.id === PLUGIN_PANEL_ID,
        );
        const panelsTitle =
          pluginsPanel !== undefined && pluginsPanel.title !== PLUGIN_PANEL_ID
            ? pluginsPanel.title
            : api.t("pluginsParentTitle");
        const surface = pluginSurface();
        const hasNavigation = surface.navigation !== undefined;
        const visibleCatalog = snapshot.filter(
          (entry) =>
            entry.kind === "panel" ||
            (surface.canDriveTabs && (entry.kind === "tab" || entry.kind === "item")),
        );
        const bundleEntries = hasNavigation
          ? collectBundleEntries(bundles.items, bundles.livePlugins, {
              activeLocale,
              isDesktop: "dshDesktop" in globalThis,
              parentTitle: panelsTitle,
            })
          : [];
        // Empty input keeps the full catalog in hierarchy order: local pages
        // first, then remote plugin pages appended as they arrive. Filtering
        // ranks the same set by fuzzy score instead of hiding a category.
        const matched = filterEntries([...visibleCatalog, ...bundleEntries], filter);
        const navigationSnapshot =
          typeof surface.instance?.getSnapshot === "function"
            ? surface.instance.getSnapshot()
            : undefined;

        const rows = matched.map(({ entry, positions }) => {
          const current = isCurrentPage(
            entry,
            context.activePanelId,
            surface,
            navigationSnapshot,
          );
          return {
            key: entry.key,
            title: entry.title,
            positions,
            meta:
              entry.metaText === undefined || entry.metaText === ""
                ? []
                : [{ text: entry.metaText, className: "dqs-panel-id" }],
            badge: current ? api.t("current") : undefined,
            run() {
              if (current) {
                panel.close();
                return;
              }
              openEntry(entry, context);
            },
          };
        });

        let emptyText = null;
        if (rows.length === 0) {
          const hasPages = visibleCatalog.length + bundleEntries.length > 0;
          emptyText = hasPages ? api.t("emptyPanelMatches") : api.t("emptyPanels");
        }
        const isBundleError = bundles.status === "error" && hasNavigation;

        return {
          placeholder: api.t("placeholderPanels"),
          listLabel: api.t("listLabelPanels"),
          searchAria: api.t("searchAriaPanels"),
          rows,
          emptyText,
          note: isBundleError ? api.t("bundleListUnavailable") : null,
          hints: [
            { keys: ["Enter"], label: api.t("hintOpen") },
            { keys: ["Esc"], label: api.t("hintClose") },
          ],
          count: api.t("countPanels", { count: rows.length }),
          load() {
            ensureBundles();
          },
        };
      }

      bindInvalidation();
      const stopStore = store.subscribe(() => {
        syncNavigationSubscription();
        if (!disposed) panel.notify();
      });
      syncNavigationSubscription();

      return {
        styles: [STYLE],
        matchers: [prefixMatcher("#", { id: "panels", priority: 10, view })],
        dispose() {
          if (disposed) return;
          disposed = true;
          requestVersion += 1;
          stopTrackingNavigation();
          stopStore();
          for (const stop of eventDisposers.splice(0)) {
            try {
              stop();
            } catch {
              // A listener may already be released with its owning service.
            }
          }
        },
      };
    },
  };
});
