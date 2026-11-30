/**
 * Module dictionaries merged over one core dictionary.
 *
 * DSH's locale service owns the active language; this translator only needs to
 * know the id so it can walk the same fallback order the service uses: exact
 * tag, base tag, en, then zh. A missing key returns the key itself, which makes
 * a forgotten dictionary entry visible in the panel instead of rendering
 * "undefined".
 */

export function createTranslator({ locale, dictionaries = {} } = {}) {
  const modules = new Map();

  function language() {
    try {
      const snapshot = locale?.getSnapshot?.();
      return typeof snapshot?.active === "string" ? snapshot.active : "en";
    } catch {
      return "en";
    }
  }

  function candidates(active) {
    const base = String(active).split("-")[0];
    return [...new Set([active, base, "en", "zh"])];
  }

  function lookup(table, active, key) {
    if (table === undefined || table === null) return undefined;
    for (const candidate of candidates(active)) {
      const dictionary = table[candidate];
      if (dictionary !== undefined && Object.hasOwn(dictionary, key)) {
        return dictionary[key];
      }
    }
    return undefined;
  }

  /**
   * Join a list parameter with the separator the active language uses.
   *
   * Only the two shipped languages matter: Chinese takes the enumeration comma
   * and everything else takes a plain comma, so a view can pass an array of
   * mode seeds without knowing which language is on screen.
   */
  function listSeparator(active) {
    return String(active).split("-")[0].toLocaleLowerCase() === "zh" ? "、" : ", ";
  }

  function interpolate(text, params, active) {
    if (params === undefined || params === null) return text;
    return text.replace(/\{(\w+)\}/gu, (match, name) => {
      if (!Object.hasOwn(params, name)) return match;
      const value = params[name];
      return Array.isArray(value)
        ? value.map((item) => String(item)).join(listSeparator(active))
        : String(value);
    });
  }

  /**
   * Translate one key. `moduleId` null means the core dictionary.
   * @param {string|null} moduleId
   * @param {string} key
   * @param {Record<string, unknown>} [params]
   */
  function t(moduleId, key, params) {
    const active = language();
    let text = moduleId === null ? undefined : lookup(modules.get(moduleId), active, key);
    if (text === undefined) text = lookup(dictionaries, active, key);
    if (text === undefined) return key;
    return interpolate(text, params, active);
  }

  function add(moduleId, table) {
    if (modules.has(moduleId)) {
      throw new Error(`dsh-quick-switcher: locale for module "${moduleId}" is already registered`);
    }
    modules.set(moduleId, table);
    return () => {
      modules.delete(moduleId);
    };
  }

  /**
   * Look one key up in a named language without switching the active one.
   *
   * The shortcut editor searches aliases literally, so a command generated from
   * a module entry needs both the Chinese and the English title even though
   * only one of them is on screen. Returns undefined for a missing key instead
   * of the key itself, because an alias equal to a dictionary key would be
   * noise in the editor.
   */
  function findIn(languageTag, moduleId, key) {
    if (typeof languageTag !== "string" || languageTag === "") return undefined;
    const text = moduleId === null ? undefined : lookup(modules.get(moduleId), languageTag, key);
    if (text !== undefined) return text;
    return lookup(dictionaries, languageTag, key);
  }

  return { t, add, language, findIn };
}
