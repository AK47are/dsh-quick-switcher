/* Minimal stateful React hook emulator for the side-question focus test.
 *
 * react-stub.js returns only the initial hook values and never runs effects,
 * which is enough for plain render assertions. This stub keeps hook slots
 * across renders, runs changed effects after building the tree, and gives
 * object refs a focusable stand-in so focus transitions can be observed. The
 * state sits on globalThis because esbuild bundles this file into the tested
 * module while the test also imports it directly. */

const STATE_KEY = Symbol.for("dsh-quick-switcher.tests.react-effects");
const state =
  globalThis[STATE_KEY] ??
  (globalThis[STATE_KEY] = { hooks: [], cursor: 0, pending: [], focused: [] });

/** Drop every hook slot and recorded focus call between test cases. */
export function __reset() {
  state.hooks = [];
  state.cursor = 0;
  state.pending = [];
  state.focused = [];
}

/** Focus calls recorded since the last reset, oldest first. */
export function __focused() {
  return state.focused;
}

/** Render one function component, attach object refs, and run changed effects. */
export function __render(component, props) {
  state.cursor = 0;
  state.pending = [];
  const tree = component(props);
  attachRefs(tree);
  for (const entry of state.pending) {
    if (typeof entry.slot.cleanup === "function") entry.slot.cleanup();
    const cleanup = entry.effect();
    entry.slot.deps = entry.deps;
    entry.slot.cleanup = typeof cleanup === "function" ? cleanup : null;
  }
  return tree;
}

function attachRefs(node) {
  if (Array.isArray(node)) {
    for (const child of node) attachRefs(child);
    return;
  }
  if (node === null || typeof node !== "object") return;
  const ref = node.props?.ref;
  if (ref !== null && typeof ref === "object" && "current" in ref) {
    ref.current = {
      focus(options) {
        state.focused.push({
          className: node.props?.className ?? null,
          options,
        });
      },
    };
  }
  if (node.children !== undefined) attachRefs(node.children);
}

function sameDeps(previous, next) {
  if (previous === undefined || next === undefined) return false;
  if (previous.length !== next.length) return false;
  return previous.every((value, index) => Object.is(value, next[index]));
}

export const Fragment = Symbol.for("react.fragment");

export function createElement(type, props, ...children) {
  return { type, props, children };
}

export function useState(initial) {
  const index = state.cursor++;
  if (!(index in state.hooks)) {
    state.hooks[index] = {
      value: typeof initial === "function" ? initial() : initial,
    };
  }
  const slot = state.hooks[index];
  return [
    slot.value,
    (next) => {
      slot.value = typeof next === "function" ? next(slot.value) : next;
    },
  ];
}

export function useReducer(reducer, initial, init) {
  const index = state.cursor++;
  if (!(index in state.hooks)) {
    state.hooks[index] = { value: init ? init(initial) : initial };
  }
  const slot = state.hooks[index];
  return [
    slot.value,
    (action) => {
      slot.value = reducer(slot.value, action);
    },
  ];
}

export function useRef(initial) {
  const index = state.cursor++;
  if (!(index in state.hooks)) state.hooks[index] = { current: initial };
  return state.hooks[index];
}

export function useMemo(factory, deps) {
  const index = state.cursor++;
  const previous = state.hooks[index];
  if (previous !== undefined && sameDeps(previous.deps, deps)) return previous.value;
  const value = factory();
  state.hooks[index] = { value, deps };
  return value;
}

export function useCallback(callback, deps) {
  const index = state.cursor++;
  const previous = state.hooks[index];
  if (previous !== undefined && sameDeps(previous.deps, deps)) return previous.value;
  state.hooks[index] = { value: callback, deps };
  return callback;
}

function scheduleEffect(effect, deps) {
  const index = state.cursor++;
  if (!(index in state.hooks)) {
    state.hooks[index] = { deps: undefined, cleanup: null };
  }
  const slot = state.hooks[index];
  if (deps !== undefined && sameDeps(slot.deps, deps)) return;
  state.pending.push({ slot, effect, deps });
}

export function useEffect(effect, deps) {
  scheduleEffect(effect, deps);
}

export function useLayoutEffect(effect, deps) {
  scheduleEffect(effect, deps);
}

export function useSyncExternalStore(_subscribe, getSnapshot) {
  return getSnapshot();
}

export function useId() {
  return "test-id";
}

export default {
  Fragment,
  createElement,
  useState,
  useReducer,
  useRef,
  useMemo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  useId,
};
