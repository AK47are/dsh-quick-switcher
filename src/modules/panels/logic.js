/* Page catalog projection and its subscribable snapshot. */

/**
 * A main panel is one full-page entry the sidebar's panel list opens. DSH
 * registers a navigation row in the `sidebar.panellist` list slot and the page
 * component in the layout's `main` keyed slot under the same id; the sidebar
 * derives its rows from that list and `ctx.layout.selectPanel(id)` selects one.
 * The switcher reads the same list instead of naming panels.
 */
export const PANEL_SLOT = "sidebar.panellist";

/**
 * Lists declared by the Plugins page while that page is available: the tabs
 * after the built-in Installed tab, and the official plugin configuration
 * items. Both are ordinary list slots, so reading them keeps contributed
 * tabs and official items live without naming any of them here.
 */
export const TAB_SLOT = "plugins.tab";
export const ITEM_SLOT = "plugins.item";

/** Layout slot whose `plugins` entry owns the Plugins page navigation store. */
export const MAIN_SLOT = "main";

/** Panel id the navigation service and its store belong to. */
export const PLUGIN_PANEL_ID = "plugins";

/**
 * Bundle names the Plugins page deliberately hides, copied from
 * `@deepseek-ai/dsh-official-bundles` as used by the client plugin manager in
 * DSH 0.3.0-rc.2. The Host lists these bundles too; without the same filter
 * the switcher would offer rows whose page the manager refuses to open. Review
 * both sets when the bundle manager changes.
 */
export const HIDDEN_BUNDLES = new Set([
  "@deepseek-ai/dsh-base",
  "@deepseek-ai/dsh-web-app",
  "@deepseek-ai/dsh-desktop-host",
  "@deepseek-ai/dsh-headless",
  "@deepseek-ai/dsh-sdk-app",
  "@deepseek-ai/dsh-sdk-preset",
  "@deepseek-ai/dsh-acp-app",
  "@deepseek-ai/dsh-sdk-minimal",
  "@deepseek-ai/dsh-cua-mcp",
  "@deepseek-ai/dsh-experimental-tool-worktree",
  "@deepseek-ai/dsh-client-ui-exec-host",
]);

/** Bundles whose cards and detail pages exist only in the Desktop renderer. */
export const DESKTOP_ONLY_BUNDLES = new Set([
  "@deepseek-ai/dsh-office-frame-forwarding-bundle",
]);

/**
 * Pick a display string out of one slot label.
 *
 * DSH accepts a plain string, a function re-evaluated on locale changes, or a
 * language map. All three are resolved here because the slot's own label helper
 * lives in a client module this bundle does not depend on.
 */
function localizedText(value, activeLocale) {
  if (typeof value === "string") return value.trim();
  if (value === null || typeof value !== "object" || Array.isArray(value)) return "";
  const ordered = [activeLocale, "zh", "en"];
  for (const language of ordered) {
    if (typeof language !== "string" || language === "") continue;
    const text = value[language];
    if (typeof text === "string" && text.trim() !== "") return text.trim();
  }
  for (const text of Object.values(value)) {
    if (typeof text === "string" && text.trim() !== "") return text.trim();
  }
  return "";
}

/** Resolve one registration's label, tolerating a throwing label function. */
export function resolvePanelLabel(label, activeLocale = "") {
  if (typeof label === "function") {
    try {
      return localizedText(label(), activeLocale);
    } catch {
      // A broken label belongs to the plugin that registered it; falling back
      // to the id keeps that page reachable and the list rendering.
      return "";
    }
  }
  return localizedText(label, activeLocale);
}

function optionsOf(registration) {
  const options = registration?.options ?? registration;
  return options !== null && typeof options === "object" ? options : null;
}

function idOf(options) {
  return typeof options.id === "string" ? options.id.trim() : "";
}

function orderOf(options) {
  return typeof options.order === "number" && Number.isFinite(options.order)
    ? options.order
    : 0;
}

/**
 * Project the main-panel registrations onto searchable entries.
 *
 * Ordering copies the sidebar exactly: ascending `order`, and registration
 * order for equal values, which the stable sort preserves. A panel with no
 * label falls back to its id so it stays visible and searchable. Duplicate ids
 * are collapsed because the layout can only hold one entry per id.
 */
export function collectPanelEntries(registrations, activeLocale = "") {
  const seen = new Set();
  const entries = [];
  for (const registration of Array.isArray(registrations) ? registrations : []) {
    const options = optionsOf(registration);
    if (options === null) continue;
    const id = idOf(options);
    if (id === "" || seen.has(id)) continue;
    seen.add(id);

    const label = resolvePanelLabel(options.label, activeLocale);
    const title = label === "" ? id : label;
    const idText = id === title ? "" : id;
    entries.push({
      key: `p:${id}`,
      kind: "panel",
      id,
      order: orderOf(options),
      title,
      titleLower: title.toLocaleLowerCase(),
      metaLower: id.toLocaleLowerCase(),
      // The row shows the id underneath the title. It is the searchable
      // English term, and it doubles as the marker that separates a panel row
      // from a session row, which shows a workspace and a time instead.
      idText,
      metaText: idText,
    });
  }
  entries.sort((left, right) => left.order - right.order);
  return entries;
}

/**
 * Project one Plugins-page list slot onto child entries.
 *
 * Children carry the parent title as a breadcrumb so a tab, an official
 * configuration item and a main panel with the same label stay distinguishable.
 * Only the child's own id feeds `metaLower`; typing the parent name therefore
 * keeps the result on the main panel row instead of unfolding every child.
 */
function collectChildEntries(registrations, kind, prefix, parentTitle, activeLocale) {
  const seen = new Set();
  const entries = [];
  for (const registration of Array.isArray(registrations) ? registrations : []) {
    const options = optionsOf(registration);
    if (options === null) continue;
    const id = idOf(options);
    if (id === "" || seen.has(id)) continue;
    seen.add(id);

    const label = resolvePanelLabel(options.label, activeLocale);
    const title = label === "" ? id : label;
    const metaText = title === id ? parentTitle : `${parentTitle} › ${id}`;
    entries.push({
      key: `${prefix}:${id}`,
      kind,
      id,
      order: orderOf(options),
      title,
      titleLower: title.toLocaleLowerCase(),
      metaLower: id.toLocaleLowerCase(),
      idText: id === title ? "" : id,
      metaText,
    });
  }
  entries.sort((left, right) => left.order - right.order);
  return entries;
}

/** Project the contributed tabs after the built-in Installed tab. */
export function collectTabEntries(registrations, parentTitle, activeLocale = "") {
  return collectChildEntries(registrations, "tab", "t", parentTitle, activeLocale);
}

/** Project the official plugin configuration items listed on the Plugins page. */
export function collectItemEntries(registrations, parentTitle, activeLocale = "") {
  return collectChildEntries(registrations, "item", "i", parentTitle, activeLocale);
}

function rowsRunning(bundle, enabledRows) {
  return (Array.isArray(bundle.rows) ? bundle.rows : []).some((row) => {
    if (row?.enabled === true) return true;
    return typeof row?.entryId === "string" && enabledRows.get(row.entryId) === true;
  });
}

/**
 * Whether the Plugins page would list this bundle as a card.
 *
 * The rules mirror the page: hidden bundles stay hidden, Desktop-only bundles
 * disappear in the Web renderer, a default-hidden bundle appears only while
 * it is enabled, installed or has a running row, and an ordinary card needs an
 * installation, an official catalog entry or a reported error. `enabledRows`
 * maps live entry ids to their running state, which is how a bundle row can
 * run while the bundle itself is not selected.
 */
function isListedBundle(bundle, enabledRows, isDesktop) {
  if (bundle === null || typeof bundle !== "object") return false;
  const name = typeof bundle.name === "string" ? bundle.name.trim() : "";
  if (name === "" || HIDDEN_BUNDLES.has(name)) return false;
  if (!isDesktop && DESKTOP_ONLY_BUNDLES.has(name)) return false;
  const isDefaultHidden = bundle.listedByDefault === false;
  if (
    isDefaultHidden &&
    bundle.enabled !== true &&
    bundle.installed !== true &&
    !rowsRunning(bundle, enabledRows)
  ) {
    return false;
  }
  return bundle.installed === true || bundle.official === true || bundle.error !== undefined;
}

/**
 * Project the visible Plugins-page bundles onto detail-page entries.
 *
 * DSH returns every bundle it knows about, including the base bundles the
 * page hides. The page itself shows non-official bundles only when installed;
 * official bundles include the experimental cards and on-demand catalog offers
 * that may not be installed yet. Disabled installations stay listed because
 * their page is where the plugin is switched on again. Bundle entries are
 * ordered by package name so ties in fuzzy scoring stay stable across locales.
 */
export function collectBundleEntries(bundles, livePlugins, options = {}) {
  const {
    activeLocale = "",
    isDesktop = false,
    parentTitle = "",
  } = options ?? {};
  const enabledRows = new Map();
  for (const live of Array.isArray(livePlugins) ? livePlugins : []) {
    if (typeof live?.entryId === "string") enabledRows.set(live.entryId, live.enabled === true);
  }
  const seen = new Set();
  const entries = [];
  for (const bundle of Array.isArray(bundles) ? bundles : []) {
    if (!isListedBundle(bundle, enabledRows, isDesktop)) continue;
    if (bundle.official !== true && bundle.installed !== true) continue;
    const id = bundle.name.trim();
    if (seen.has(id)) continue;
    seen.add(id);

    const label = resolvePanelLabel(bundle.meta?.title, activeLocale);
    const title = label === "" ? id : label;
    const metaText = title === id ? parentTitle : `${parentTitle} › ${id}`;
    entries.push({
      key: `b:${id}`,
      kind: "bundle",
      id,
      order: 0,
      title,
      titleLower: title.toLocaleLowerCase(),
      metaLower: id.toLocaleLowerCase(),
      idText: title === id ? "" : id,
      metaText,
    });
  }
  entries.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return entries;
}

/** True when two entry lists describe the same rows in the same order. */
function sameEntries(left, right) {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (
      a.key !== b.key ||
      a.kind !== b.kind ||
      a.id !== b.id ||
      a.title !== b.title ||
      a.order !== b.order ||
      a.metaText !== b.metaText ||
      a.metaLower !== b.metaLower ||
      a.titleLower !== b.titleLower
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Hold the current page entries in a subscribable snapshot.
 *
 * The list is rebuilt whenever a contributing slot or the locale moves. The
 * equality check keeps unrelated dictionary registrations from re-rendering an
 * open panel.
 */
export function createPanelStore(evaluate) {
  let entries = [];
  const listeners = new Set();
  return {
    getSnapshot: () => entries,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh() {
      const next = evaluate();
      if (sameEntries(entries, next)) return entries;
      entries = next;
      for (const listener of [...listeners]) listener();
      return entries;
    },
  };
}
