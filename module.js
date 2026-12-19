/**
 * Public module contract for dsh-quick-switcher.
 *
 * Other client plugins import this file to declare a module, then hand the
 * returned definition to the running plugin's `quickSwitcher` service. The
 * file stays dependency free so an external bundle can import it without
 * pulling in the panel, React, or any DSH service.
 *
 * The setup function runs once when the module is registered, not when this
 * file is imported. Everything it returns is validated by the registry before
 * any contribution is applied.
 */

/** Version of the module contract the running plugin accepts. */
export const API_VERSION = 1;

/** Module and matcher ids stay readable in logs, mode state and settings paths. */
const ID_PATTERN = /^[a-z][a-z0-9-]*$/u;

/**
 * Declare a module.
 *
 * The id comes before setup because the setup API is scoped to it: translation
 * keys, settings reads and log prefixes all resolve through the id. The
 * returned definition is the value `quickSwitcher.register` accepts; callers
 * that do not import this file can pass the same `{ id, setup }` shape.
 *
 * @param {string} id stable module id, lowercase letters, digits and hyphens
 * @param {(api: ModuleApi) => ModuleSpec} setup runs once at registration
 * @returns {ModuleDefinition}
 */
export function defineModule(id, setup) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) {
    throw new TypeError(
      `dsh-quick-switcher: module id must match ${ID_PATTERN.source}, got ${JSON.stringify(id)}`,
    );
  }
  if (typeof setup !== "function") {
    throw new TypeError(`dsh-quick-switcher: module "${id}" setup must be a function`);
  }
  return Object.freeze({ id, setup });
}

/**
 * @typedef {object} ModuleDefinition
 * @property {string} id
 * @property {(api: ModuleApi) => ModuleSpec} setup
 */

/**
 * Build a matcher from a leading trigger.
 *
 * The common case is a prefix: `prefixMatcher(">", { id, view })` claims every
 * query that starts with ">" and hands the rest to the view as `{ filter }`.
 * Pass an array to accept several triggers: the first entry that matches in
 * array order wins, and the rest of the query is handed on as before. Pass
 * `map` for a different state shape, `priority` when another module can claim
 * the same query, and `mode` when several matchers implement one mode. A
 * matcher built here is a plain object, so a module may still write `match` by
 * hand for regex or stateful triggers; `suffixMatcher` covers trailing ones.
 *
 * @param {string | readonly string[]} prefix
 * @param {{
 *   id: string,
 *   view: (state: unknown, panel: PanelContext) => PanelView,
 *   priority?: number,
 *   mode?: string,
 *   map?: (text: string, panel: PanelContext) => unknown,
 * }} options
 * @returns {Matcher}
 */
export function prefixMatcher(prefix, options) {
  const candidates = typeof prefix === "string" ? [prefix] : prefix;
  if (
    !Array.isArray(candidates) ||
    candidates.length === 0 ||
    candidates.some((item) => typeof item !== "string")
  ) {
    throw new TypeError(
      "dsh-quick-switcher: prefixMatcher needs a string prefix or a non-empty array of string prefixes",
    );
  }
  // Copy the triggers so a caller mutating its array cannot change the matcher
  // after the registry has already sorted it.
  const prefixes = [...candidates];
  const { id, view, priority = 0, mode, map } = options ?? {};
  if (typeof id !== "string" || id === "") {
    throw new TypeError("dsh-quick-switcher: prefixMatcher needs a matcher id");
  }
  if (typeof view !== "function") {
    throw new TypeError(`dsh-quick-switcher: prefixMatcher "${id}" needs a view function`);
  }
  if (map !== undefined && typeof map !== "function") {
    throw new TypeError(`dsh-quick-switcher: prefixMatcher "${id}" map must be a function`);
  }
  const stateOf = map ?? ((text) => ({ filter: text }));
  return {
    id,
    priority,
    mode,
    match(query, panel) {
      if (typeof query !== "string") return null;
      const hit = prefixes.find((item) => query.startsWith(item));
      if (hit === undefined) return null;
      return stateOf(query.slice(hit.length), panel);
    },
    view,
  };
}

/**
 * Build a matcher from a trailing trigger.
 *
 * `suffixMatcher("?", { id, view })` claims every query that ends with "?" and
 * hands the text before the mark to the view as `{ filter }`. Pass an array to
 * accept several triggers: the first entry that matches in array order wins,
 * and the mark is consumed, so the state never contains it. The matcher is a
 * plain object, like the one `prefixMatcher` returns, and its `mode` may name
 * the same mode as another matcher so commands still see one mode.
 *
 * A suffix matcher must be given a lower priority than the prefix matchers
 * that own the same query language: the registry resolves by priority first,
 * so an explicit prefix keeps winning over a trailing mark.
 *
 * @param {string | readonly string[]} suffix
 * @param {{
 *   id: string,
 *   view: (state: unknown, panel: PanelContext) => PanelView,
 *   priority?: number,
 *   mode?: string,
 *   map?: (text: string, panel: PanelContext) => unknown,
 * }} options
 * @returns {Matcher}
 */
export function suffixMatcher(suffix, options) {
  const candidates = typeof suffix === "string" ? [suffix] : suffix;
  if (
    !Array.isArray(candidates) ||
    candidates.length === 0 ||
    candidates.some((item) => typeof item !== "string")
  ) {
    throw new TypeError(
      "dsh-quick-switcher: suffixMatcher needs a string suffix or a non-empty array of string suffixes",
    );
  }
  // Copy the triggers for the same reason as prefixMatcher: the registry sorts
  // the matcher once and a later mutation of the caller's array must not change
  // what a settled query resolves to.
  const suffixes = [...candidates];
  const { id, view, priority = 0, mode, map } = options ?? {};
  if (typeof id !== "string" || id === "") {
    throw new TypeError("dsh-quick-switcher: suffixMatcher needs a matcher id");
  }
  if (typeof view !== "function") {
    throw new TypeError(`dsh-quick-switcher: suffixMatcher "${id}" needs a view function`);
  }
  if (map !== undefined && typeof map !== "function") {
    throw new TypeError(`dsh-quick-switcher: suffixMatcher "${id}" map must be a function`);
  }
  const stateOf = map ?? ((text) => ({ filter: text }));
  return {
    id,
    priority,
    mode,
    match(query, panel) {
      if (typeof query !== "string") return null;
      const hit = suffixes.find((item) => query.endsWith(item));
      if (hit === undefined) return null;
      return stateOf(query.slice(0, query.length - hit.length), panel);
    },
    view,
  };
}

/**
 * Static capabilities handed to every module setup once per plugin load.
 *
 * @typedef {object} ModuleApi
 * @property {string} id
 * @property {(key: string, params?: Record<string, unknown>) => string} t
 * @property {Record<string, unknown>} services injected DSH services
 * @property {(name: string) => unknown} get optional service lookup
 * @property {ModuleSettingsScope} settings
 * @property {ModulePanelController} panel
 * @property {ModuleShared} shared
 * @property {(callback: () => unknown, label?: string) => () => void} effect
 * @property {{ info: Function, warn: Function, error: Function }} log
 */

/**
 * Named stores a module may publish to or read from without importing the
 * module that owns the data. A name nobody published yet reads as null.
 *
 * @typedef {object} ModuleShared
 * @property {(name: string) => SharedStore} store
 */

/**
 * @typedef {object} SharedStore
 * @property {string} name
 * @property {() => unknown} getSnapshot
 * @property {(value: unknown) => void} publish
 * @property {(listener: (value: unknown) => void) => () => void} subscribe
 */

/**
 * @typedef {object} ModuleSettingsScope
 * @property {(fieldId: string) => unknown} get
 * @property {(fieldId: string, value: unknown) => void} set
 * @property {(listener: () => void) => () => void} subscribe
 */

/**
 * @typedef {object} ModulePanelController
 * @property {(options?: { seed?: string }) => void} open
 * @property {() => void} close
 * @property {() => void} toggle
 * @property {() => boolean} isOpen
 * @property {() => { open: boolean, seed: string, generation: number, mode: string|null, query: string }} getState
 * @property {(listener: () => void) => () => void} subscribe
 * @property {() => Array<{ id: string, order: number, matchers: string[] }>} list
 */

/**
 * @typedef {object} ModuleSpec
 * @property {number} [apiVersion]
 * @property {number} [order]
 * @property {string} [labelKey]
 * @property {string} [descriptionKey] one line shown under the module switch
 * @property {string[]} [dependencies] module ids whose data this module reads
 * @property {Record<string, Record<string, string>>} [locale]
 * @property {ModuleEntry} [entry] declares how a direct-open command reaches this mode
 * @property {ModuleSettingsDecl} [settings]
 * @property {ModuleCommand[]} [commands]
 * @property {ModuleSlot[]} [slots]
 * @property {Record<string, ModuleViewRenderer>} [views]
 * @property {(panel: PanelContext) => ModuleMount} [mount]
 */

/**
 * How the core opens this module's mode directly.
 *
 * The seed is typed into the panel input, so it must resolve back to this
 * module's matcher when every module is mounted. `mode` names the mode the
 * command compares against to decide whether the panel already shows this
 * mode; it defaults to the module id. The core registers one DSH command per
 * entry with the id `quickSwitcher.mode.<module id>`, a label prefixed with the
 * plugin name, aliases from the module id and both language titles, and no
 * default key unless the entry declares `defaults`. A module without an entry
 * gets no direct-open command and is not offered as the default open mode.
 *
 * @typedef {object} ModuleEntry
 * @property {string} seed query pre-filled when the command opens the panel, also the trigger the empty-state sentence names
 * @property {() => string} [seedOf] query computed at open time, replacing `seed` for the landing query; it must stay inside the mode `seed` names, and a throw or a non-string result falls back to `seed`
 * @property {string} [mode] mode id to compare against the open panel
 * @property {string} [labelKey] mode name shown in the command label and default-mode options
 * @property {string[]} [aliases] extra search words for the shortcut editor
 * @property {Record<string, object>} [defaults] key specs keyed by `runtime:platform`
 */

/**
 * @typedef {object} ModuleMount
 * @property {Function[]} [providers]
 * @property {string[]} [styles] static CSS owned by the module, injected while it is enabled and the panel is open
 * @property {Matcher[]} [matchers]
 * @property {() => void} [dispose]
 *
 * Extra fields on the returned object are kept and handed to this module's
 * providers and content renderers as `instance`, so a detail view can read the
 * module's own store, UI state and actions.
 */

/**
 * @typedef {object} Matcher
 * @property {string} id globally unique, also the default mode id published to the controller
 * @property {number} [priority] higher claims first, default 0
 * @property {string} [mode] mode id published instead of id, for matchers that share one mode
 * @property {(query: string, panel: PanelContext) => unknown} match null declines
 * @property {(state: unknown, panel: PanelContext) => PanelView} view
 */

/**
 * @typedef {object} PanelContext
 * @property {string|null} currentSessionId
 * @property {string|null} activePanelId
 * @property {unknown} pending
 * @property {number} now
 * @property {string} query
 * @property {(key: string, params?: object) => string} t
 * @property {Record<string, unknown>} services
 * @property {(name: string) => unknown} get
 * @property {(options?: { restoreFocus?: boolean }) => void} close
 * @property {(query: string, options?: { selectedKey?: string, caret?: "end" }) => void} setQuery
 * @property {() => void} focusInput
 * @property {() => void} notify
 * @property {(text: string|null) => void} setNotice
 * @property {(text: string|null) => void} setError
 * @property {Element|null} previousFocus
 */

/**
 * One matcher's rendered surface.
 *
 * `keydown` is optional. On a list view it runs before the shell's Tab, arrow,
 * Enter and digit handling and returns true when the module consumed the key;
 * the third argument is the row under the caret. Tab is only delivered to a
 * list view while the input owns the caret, so a moved focus can still cycle.
 * A content view keeps the letter keys and receives the last highlighted row
 * for reference.
 *
 * @typedef {object} PanelView
 * @property {string} [placeholder]
 * @property {string} [searchAria]
 * @property {string} [listLabel]
 * @property {PanelRow[]} rows
 * @property {string|null} [emptyText]
 * @property {string|null} [note]
 * @property {Array<{ keys: string[], label: string }>} [hints] Footer hints; each key may name one key or a chord such as Shift+Enter, and the shell lays the platform keycaps out from it
 * @property {string} [count]
 * @property {() => void} [load]
 * @property {ContentDescriptor} [content]
 * @property {ContentDescriptor} [footer]
 * @property {boolean} [inputLocked]
 * @property {(event: KeyboardEvent, panel: PanelContext, row?: PanelRow) => boolean} [keydown]
 */

/**
 * @typedef {object} PanelRow
 * @property {string|number} key
 * @property {string} title
 * @property {Set<number>|null} [positions]
 * @property {Array<{ text: string, className?: string, positions?: Set<number>|null }>} [meta]
 * @property {string} [className]
 * @property {string} [titleClassName]
 * @property {string} [mainClassName] extra class on the block holding title and meta, for a one-line row
 * @property {string} [icon]
 * @property {string[]} [keys] keycaps shown at the row's trailing edge
 * @property {string|null} [badge]
 * @property {{ state: string, label?: string }|null} [status]
 * @property {string|null} [trailing]
 * @property {boolean} [action] excluded from the initial caret
 * @property {() => void} [run]
 * @property {() => void} [shiftRun]
 */

/**
 * @typedef {object} ContentDescriptor
 * @property {string} kind
 * @property {object} [props]
 */

/**
 * @typedef {object} ModuleViewRenderer
 * @property {Function} [content]
 * @property {Function} [footer]
 */

/**
 * @typedef {object} ModuleSettingsDecl
 * @property {string} labelKey
 * @property {string} [descriptionKey]
 * @property {SettingsGroup[]} groups
 */

/**
 * @typedef {object} SettingsGroup
 * @property {string} [id]
 * @property {string} [labelKey]
 * @property {SettingsField[]} fields
 */

/**
 * A custom field renders its own control.
 *
 * `render` is called with `{ field, value, set, t }` and returns a React
 * element. It may return another component's element, which lets the control use
 * hooks and read data the declaration closure captured (a remote catalog, for
 * example). The store does not validate a custom value, so the control and every
 * reader must handle a missing or stale value themselves.
 *
 * @typedef {object} SettingsField
 * @property {string} id unique inside the module
 * @property {"boolean"|"choice"|"number"|"custom"} type
 * @property {unknown} default
 * @property {string} [labelKey]
 * @property {string} [descriptionKey]
 * @property {string} [hintKey]
 * @property {number} [min]
 * @property {number} [max]
 * @property {number} [step]
 * @property {Array<{ value: string|number, labelKey: string }>} [options]
 * @property {(props: { field: SettingsField, value: unknown, set: (value: unknown) => void, t: (key: string, params?: object) => string }) => unknown} [render]
 */

/**
 * @typedef {object} ModuleCommand
 * @property {string} id
 * @property {() => string} label
 * @property {string[]} [aliases]
 * @property {object} [defaults]
 * @property {string[]} [regions]
 * @property {string[]} [modals]
 * @property {() => { status: string, run?: () => void, reason?: string }} resolve
 */

/**
 * @typedef {object} ModuleSlot
 * @property {string} name
 * @property {string} id
 * @property {number} [order]
 * @property {string} [locale]
 * @property {() => object} [inject]
 * @property {Function} component
 */
