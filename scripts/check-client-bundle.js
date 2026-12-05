/* Release smoke check: load the built client bundle the way DSH's module
 * loader does, with React and primitives stubbed, and verify the factory
 * registers a plugin object without touching the DOM at load time. The source
 * tests import src directly, so this is the only check that exercises the
 * shipped client artifact. */

import { readFileSync } from "node:fs";
import vm from "node:vm";

const code = readFileSync(new URL("../client.js", import.meta.url), "utf8");

let registered = null;
const sandbox = {
  window: {
    __ModuleLoader__: {
      load(definition) {
        registered = definition;
      },
    },
  },
  console,
  setTimeout,
  clearTimeout,
  queueMicrotask,
};
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: "client.js" });

if (registered === null) throw new Error("the bundle did not register a module");
if (registered.id !== "dsh-quick-switcher") {
  throw new Error(`unexpected module id: ${registered.id}`);
}

const reactStub = new Proxy(
  {
    Fragment: Symbol("Fragment"),
    createElement: () => null,
    useState: () => [undefined, () => {}],
    useEffect: () => {},
    useRef: () => ({ current: null }),
    useMemo: (factory) => factory(),
    useCallback: (callback) => callback,
  },
  {
    get(target, key) {
      return key in target ? target[key] : () => null;
    },
  },
);

const plugin = registered.factory((id) => (id === "react" ? reactStub : {}));
if (plugin === null || typeof plugin !== "object") {
  throw new Error("the factory did not return the plugin object");
}
if (typeof plugin.apply !== "function") {
  throw new Error("the plugin object has no apply function");
}
console.log(
  `client bundle loads: id=${registered.id}, inject=${Array.isArray(plugin.inject) ? plugin.inject.length : 0}`,
);
