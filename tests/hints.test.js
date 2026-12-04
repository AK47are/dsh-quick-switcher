/* Footer hints: a declared chord expands into the platform's tokens, the
 * Windows "+" is punctuation rather than a key, and a symbol keycap carries the
 * word a screen reader should say. The test bundles the real component with the
 * same React and primitives stubs the row test uses. */

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

async function loadHints() {
  const entry = fileURLToPath(new URL("../src/core/panel/hints.js", import.meta.url));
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
  const directory = await mkdtemp(join(tmpdir(), "dqs-hints-"));
  const file = join(directory, "hints.mjs");
  try {
    await writeFile(file, result.outputFiles[0].text, "utf8");
    return (await import(pathToFileURL(file).href)).Hints;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const Hints = await loadHints();

/** Expand the function components the stub leaves as element types. */
function resolve(element) {
  if (Array.isArray(element)) return element.map(resolve);
  if (element === null || typeof element !== "object") return element;
  if (typeof element.type === "function") {
    return resolve(
      element.type({
        ...(element.props ?? {}),
        children: element.children.length <= 1 ? element.children[0] : element.children,
      }),
    );
  }
  return { ...element, children: (element.children ?? []).map(resolve) };
}

function childrenOf(element) {
  return (element.children ?? [])
    .flat(Infinity)
    .filter((child) => child !== null && typeof child === "object");
}

function allByClass(element, name, found = []) {
  const className = typeof element.props?.className === "string" ? element.props.className : "";
  if (className.split(" ").includes(name)) found.push(element);
  for (const child of childrenOf(element)) allByClass(child, name, found);
  return found;
}

function textsOf(element) {
  return (element.children ?? [])
    .flat(Infinity)
    .filter((child) => child !== null)
    .map((child) => (typeof child === "object" ? child.children.join("") : String(child)));
}

test("a Windows chord keeps words and renders the separator as punctuation", () => {
  const tree = resolve(
    Hints({
      hints: [{ keys: ["Shift+Enter"], label: "只取消归档" }],
      platform: "windows",
    }),
  );
  const keycaps = allByClass(tree, "dqs-keycap");
  const separators = allByClass(tree, "dqs-key-sep");
  assert.deepEqual(keycaps.map(textsOf), [["Shift"], ["Enter"]]);
  assert.deepEqual(separators.map(textsOf), [["+"]]);
  assert.equal(separators[0].props["aria-hidden"], true);
  assert.deepEqual(textsOf(allByClass(tree, "dqs-hint")[0]), ["Shift", "+", "Enter", "只取消归档"]);
});

test("macOS prints glyphs and the accessible name", () => {
  const tree = resolve(
    Hints({
      hints: [{ keys: ["Shift+Enter"], label: "unarchive" }],
      platform: "macos",
    }),
  );
  const keycaps = allByClass(tree, "dqs-keycap");
  assert.deepEqual(keycaps.map(textsOf), [["⇧"], ["Enter"]]);
  assert.equal(keycaps[0].props["aria-label"], "Shift");
  assert.equal(keycaps[1].props["aria-label"], undefined);
  assert.equal(allByClass(tree, "dqs-key-sep").length, 0);
});

test("Linux and an unknown platform keep the words adjacent", () => {
  for (const platform of ["linux", undefined]) {
    const tree = resolve(
      Hints({ hints: [{ keys: ["Shift+Enter"], label: "fill" }], platform }),
    );
    assert.deepEqual(allByClass(tree, "dqs-keycap").map(textsOf), [["Shift"], ["Enter"]]);
    assert.equal(allByClass(tree, "dqs-key-sep").length, 0);
  }
});

test("a literal trigger key stays one keycap", () => {
  const tree = resolve(
    Hints({ hints: [{ keys: ["+"], label: "workspaces" }], platform: "windows" }),
  );
  assert.deepEqual(allByClass(tree, "dqs-keycap").map(textsOf), [["+"]]);
  assert.equal(allByClass(tree, "dqs-key-sep").length, 0);
});

test("the arrow hint keeps one keycap per arrow", () => {
  const tree = resolve(
    Hints({ hints: [{ keys: ["↑", "↓"], label: "select" }], platform: "macos" }),
  );
  assert.deepEqual(allByClass(tree, "dqs-keycap").map(textsOf), [["↑"], ["↓"]]);
});
