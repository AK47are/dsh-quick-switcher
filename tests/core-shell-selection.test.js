/* Shell selection: render the real panel shell with the effects harness so
 * row updates exercise the effects that commit the highlighted row. */

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import * as reactHarness from "./react-effects-stub.js";

async function loadShell() {
  const entry = fileURLToPath(new URL("../src/core/panel/shell.js", import.meta.url));
  const react = fileURLToPath(new URL("./react-effects-stub.js", import.meta.url));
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
          builder.onResolve({ filter: /^react$/ }, () => ({ path: react }));
          builder.onResolve(
            { filter: /^@deepseek-ai\/dsh-client-ui-primitives$/ },
            () => ({ path: primitives }),
          );
        },
      },
    ],
  });
  const directory = await mkdtemp(join(tmpdir(), "dqs-shell-"));
  const file = join(directory, "shell.mjs");
  try {
    await writeFile(file, result.outputFiles[0].text, "utf8");
    return (await import(pathToFileURL(file).href)).SwitcherShell;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const SwitcherShell = await loadShell();

// The shell reads focus and installs page listeners when it mounts. Tests only
// need the queries and calls it makes on these surfaces, not their behavior.
const dom = {
  activeElement: null,
  addEventListener() {},
  removeEventListener() {},
};
globalThis.window = dom;
globalThis.document = dom;

function walk(node, visit) {
  if (node === null || node === undefined || typeof node === "boolean") return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  if (typeof node !== "object") return;
  if (node.type !== undefined) visit(node);
  if (node.children !== undefined) walk(node.children, visit);
}

function findElement(tree, predicate) {
  let found = null;
  walk(tree, (node) => {
    if (found === null && predicate(node)) found = node;
  });
  return found;
}

function selectedKeys(tree) {
  const keys = [];
  walk(tree, (node) => {
    if (node.props?.row?.key !== undefined && node.props.selected === true) {
      keys.push(node.props.row.key);
    }
  });
  return keys;
}

function createShell(initialKeys, opened) {
  let keys = initialKeys;
  const controller = {
    mode: null,
    query: null,
    setMode(value) {
      this.mode = value;
    },
    setQuery(value) {
      this.query = value;
    },
    close() {},
  };
  const registry = {
    modules: () => [],
    mount() {
      return {
        resolve() {
          const rows = keys.map((entry) => {
            const spec = typeof entry === "string" ? { key: entry } : entry;
            return {
              key: spec.key,
              title: spec.key,
              meta: [],
              action: spec.action === true,
              run() {
                opened.push(spec.key);
              },
            };
          });
          return {
            view: {
              placeholder: "Search",
              searchAria: "Search rows",
              listLabel: "Rows",
              rows,
              emptyText: "Nothing here",
              note: null,
              hints: [],
              count: String(rows.length),
              load: undefined,
              content: null,
              footer: null,
              inputLocked: false,
              back: undefined,
              keydown: undefined,
            },
            moduleId: "fixture",
            matcherId: "fixture:rows",
            mode: "fixture",
          };
        },
        providers: () => [],
        styles: () => [],
        contentFor: () => null,
        dispose() {},
      };
    },
  };
  const t = (key) => key;
  const props = {
    registry,
    controller,
    t,
    translate: t,
    services: {},
    get: undefined,
    currentSessionId: null,
    activePanelId: null,
    pending: null,
    seed: "#",
    generation: 0,
  };
  return {
    props,
    controller,
    setKeys(next) {
      keys = next;
    },
  };
}

function pressKey(tree, key) {
  const card = findElement(tree, (node) => node.props?.className === "dqs-card");
  assert.ok(card, "the shell renders its card");
  let prevented = false;
  card.props.onKeyDown({
    key,
    nativeEvent: { isComposing: false },
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {},
  });
  return prevented;
}

function moveHighlight(shell, steps) {
  let tree = reactHarness.__renderSettled(SwitcherShell, shell.props);
  for (let step = 0; step < steps; step += 1) {
    pressKey(tree, "ArrowDown");
    tree = reactHarness.__renderSettled(SwitcherShell, shell.props);
  }
  return tree;
}

test("a surviving row keeps the highlight when the same query shrinks above it", () => {
  reactHarness.__reset();
  const opened = [];
  const shell = createShell(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"], opened);
  let tree = moveHighlight(shell, 8);
  assert.deepEqual(selectedKeys(tree), ["i"]);

  shell.setKeys(["f", "g", "h", "i", "j"]);
  tree = reactHarness.__renderSettled(SwitcherShell, shell.props);

  assert.deepEqual(selectedKeys(tree), ["i"]);
  assert.equal(pressKey(tree, "Enter"), true);
  assert.deepEqual(opened, ["i"]);
});

test("rows appended above an anchored row keep the same destination", () => {
  reactHarness.__reset();
  const opened = [];
  const shell = createShell(["a", "b", "c"], opened);
  let tree = moveHighlight(shell, 1);
  assert.deepEqual(selectedKeys(tree), ["b"]);

  shell.setKeys(["new", "a", "b", "c"]);
  tree = reactHarness.__renderSettled(SwitcherShell, shell.props);

  assert.deepEqual(selectedKeys(tree), ["b"]);
  assert.equal(pressKey(tree, "Enter"), true);
  assert.deepEqual(opened, ["b"]);
});

test("a removed anchor falls back to the clamped last row", () => {
  reactHarness.__reset();
  const opened = [];
  const shell = createShell(["a", "b", "c", "d"], opened);
  let tree = moveHighlight(shell, 3);
  assert.deepEqual(selectedKeys(tree), ["d"]);

  shell.setKeys(["a", "b", "c"]);
  tree = reactHarness.__renderSettled(SwitcherShell, shell.props);

  assert.deepEqual(selectedKeys(tree), ["c"]);
  assert.equal(pressKey(tree, "Enter"), true);
  assert.deepEqual(opened, ["c"]);
});

test("a query edit adopts the first content row instead of the old anchor", () => {
  reactHarness.__reset();
  const opened = [];
  const shell = createShell(["a", "b", "c"], opened);
  let tree = moveHighlight(shell, 2);
  assert.deepEqual(selectedKeys(tree), ["c"]);

  shell.setKeys([{ key: "action", action: true }, "x", "y"]);
  const input = findElement(tree, (node) => node.props?.className === "dqs-input");
  assert.ok(input, "the shell renders its query input");
  input.props.onChange({ target: { value: "#x" } });
  // The action row is skipped when the edited query resolves its new list.
  tree = reactHarness.__renderSettled(SwitcherShell, shell.props);

  assert.deepEqual(selectedKeys(tree), ["x"]);
  assert.equal(pressKey(tree, "Enter"), true);
  assert.deepEqual(opened, ["x"]);
});

test("rows arriving after an empty list highlight the first row", () => {
  reactHarness.__reset();
  const opened = [];
  const shell = createShell(["a", "b"], opened);
  let tree = moveHighlight(shell, 1);
  assert.deepEqual(selectedKeys(tree), ["b"]);

  shell.setKeys([]);
  tree = reactHarness.__renderSettled(SwitcherShell, shell.props);
  assert.deepEqual(selectedKeys(tree), []);

  shell.setKeys(["x", "y"]);
  tree = reactHarness.__renderSettled(SwitcherShell, shell.props);

  assert.deepEqual(selectedKeys(tree), ["x"]);
  assert.equal(pressKey(tree, "Enter"), true);
  assert.deepEqual(opened, ["x"]);
});
