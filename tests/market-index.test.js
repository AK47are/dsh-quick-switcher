import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  LEGACY_LISTING_VERSION,
  LEGACY_PLUGIN_DESCRIPTIONS,
  PLUGIN_TEMPLATE,
  addVersion,
  checkIndex,
  createVersionEntry,
  parsePublishTimestamp,
  resolveMarketSource,
  runCli,
} from "../scripts/market-index.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const indexPath = join(root, "market", "index.json");
const packagePath = join(root, "package.json");
const scriptPath = join(root, "scripts", "market-index.js");
const originalIndexText = readFileSync(indexPath, "utf8");
const realIndex = JSON.parse(originalIndexText);
const realPkg = JSON.parse(readFileSync(packagePath, "utf8"));

function listedPlugin(index = realIndex) {
  return index.plugins.find((entry) => entry.name === realPkg.name);
}

function currentRawVersion(index = realIndex) {
  return listedPlugin(index).versions.find((entry) => entry.version === realPkg.version)
    ?? listedPlugin(index).versions[0];
}

function currentPkg() {
  return { ...structuredClone(realPkg), version: currentRawVersion().version };
}

function nextUnlistedVersion() {
  const listed = new Set(listedPlugin().versions.map((entry) => entry.version));
  const [major, minor] = realPkg.version.split(/[.+-]/u, 3).map(Number);
  for (let step = 1; ; step += 1) {
    const candidate = `${major}.${minor + step}.0`;
    if (!listed.has(candidate)) return candidate;
  }
}

const nextVersion = nextUnlistedVersion();
const pkgNext = { ...structuredClone(realPkg), version: nextVersion };
const PUBLISH_TIME = Math.max(...listedPlugin().versions.map((entry) => entry.publishTimestamp)) + 86400;
const PUBLISH_TIME_TEXT = String(PUBLISH_TIME);

function makeTempWorkspace(t, { pkg = realPkg, index = realIndex } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "dqs-market-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "market"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  if (index !== null) {
    writeFileSync(join(dir, "market", "index.json"), JSON.stringify(index, null, 2) + "\n");
  }
  return dir;
}

test("generation defaults to an npm entry stamped with the caller's publish time", (t) => {
  const expected = createVersionEntry(pkgNext, PUBLISH_TIME);
  assert.deepEqual(expected, {
    version: pkgNext.version,
    publishTimestamp: PUBLISH_TIME,
    source: { type: "npm" },
    engines: { dsh: realPkg.engines.dsh },
  });

  const next = addVersion(realIndex, pkgNext, PUBLISH_TIME);
  const entry = listedPlugin(next);
  assert.deepEqual(entry.versions[0], expected);
  assert.equal(entry.versions[0].publishTimestamp, PUBLISH_TIME);

  const dir = makeTempWorkspace(t, { pkg: pkgNext });
  const lines = [];
  runCli([], { env: { MARKET_PUBLISH_TIME: PUBLISH_TIME_TEXT }, root: dir, stdout: (line) => lines.push(line) });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "market", "index.json"), "utf8")), next);
  assert.deepEqual(lines, [`market/index.json written for ${pkgNext.name}@${pkgNext.version}`]);
});

test("publish time is required from the caller and invalid values fail before writing", (t) => {
  assert.equal(parsePublishTimestamp(PUBLISH_TIME_TEXT), PUBLISH_TIME);
  assert.equal(parsePublishTimestamp(` ${PUBLISH_TIME_TEXT}\n`), PUBLISH_TIME);
  assert.throws(() => parsePublishTimestamp(undefined), /MARKET_PUBLISH_TIME is required/);
  assert.throws(() => parsePublishTimestamp(PUBLISH_TIME), /must be supplied as a string/);
  const invalid = [
    "",
    "   ",
    "abc",
    "12abc",
    "1797497640.5",
    "1e9",
    "-1",
    "+1",
    "0",
    "100000000000",
    "999999999999999999999999",
    "0x10",
    "NaN",
    "Infinity",
  ];
  for (const raw of invalid) {
    assert.throws(
      () => parsePublishTimestamp(raw),
      /positive integer number of Unix seconds below 1e11/,
      `expected ${JSON.stringify(raw)} to be rejected`,
    );
  }

  const freshDir = makeTempWorkspace(t, { pkg: pkgNext, index: null });
  const freshTarget = join(freshDir, "market", "index.json");
  assert.throws(
    () => runCli([], { env: {}, root: freshDir, stdout: () => {} }),
    /MARKET_PUBLISH_TIME is required/,
  );
  assert.equal(existsSync(freshTarget), false);
  for (const raw of ["", "0", "-1", "1797497640.5", "1e9", "0x10", "100000000000"]) {
    assert.throws(
      () => runCli([], { env: { MARKET_PUBLISH_TIME: raw }, root: freshDir, stdout: () => {} }),
      /MARKET_PUBLISH_TIME/,
    );
    assert.equal(existsSync(freshTarget), false);
  }

  const dir = makeTempWorkspace(t, { pkg: pkgNext });
  const target = join(dir, "market", "index.json");
  const before = readFileSync(target);
  assert.throws(
    () => runCli([], { env: { MARKET_PUBLISH_TIME: "1797497640.5" }, root: dir, stdout: () => {} }),
    /MARKET_PUBLISH_TIME/,
  );
  assert.deepEqual(readFileSync(target), before);
});

test("generation only supports npm and rejects attempts to select git", (t) => {
  assert.deepEqual(resolveMarketSource({}), { type: "npm" });
  assert.deepEqual(resolveMarketSource({ MARKET_SOURCE: "" }), { type: "npm" });
  assert.deepEqual(resolveMarketSource({ MARKET_SOURCE: "npm" }), { type: "npm" });
  for (const raw of ["git", "github", "NPM", " npm "]) {
    assert.throws(
      () => resolveMarketSource({ MARKET_SOURCE: raw }),
      /is not supported: only npm releases are published/,
    );
  }

  const dir = makeTempWorkspace(t, { pkg: pkgNext });
  const target = join(dir, "market", "index.json");
  const before = readFileSync(target);
  assert.throws(
    () => runCli(
      [],
      { env: { MARKET_SOURCE: "git", MARKET_PUBLISH_TIME: PUBLISH_TIME_TEXT }, root: dir, stdout: () => {} },
    ),
    /no longer creates git-pinned entries/,
  );
  assert.deepEqual(readFileSync(target), before);

  const lines = [];
  runCli(
    [],
    { env: { MARKET_SOURCE: "npm", MARKET_PUBLISH_TIME: PUBLISH_TIME_TEXT }, root: dir, stdout: (line) => lines.push(line) },
  );
  assert.deepEqual(JSON.parse(readFileSync(target, "utf8")), addVersion(realIndex, pkgNext, PUBLISH_TIME));
  assert.deepEqual(lines, [`market/index.json written for ${pkgNext.name}@${pkgNext.version}`]);
});

test("generation seeds an index that does not exist yet", (t) => {
  const dir = makeTempWorkspace(t, { pkg: pkgNext, index: null });
  const target = join(dir, "market", "index.json");
  runCli([], { env: { MARKET_PUBLISH_TIME: PUBLISH_TIME_TEXT }, root: dir, stdout: () => {} });
  const seeded = JSON.parse(readFileSync(target, "utf8"));
  assert.deepEqual(listedPlugin(seeded).versions, [createVersionEntry(pkgNext, PUBLISH_TIME)]);
  assert.doesNotThrow(() => checkIndex(seeded, pkgNext));
  assert.equal(readFileSync(indexPath, "utf8"), originalIndexText);
});

test("an existing version is never overwritten and the index stays byte-for-byte unchanged", (t) => {
  const original = structuredClone(realIndex);
  const existingNpmPkg = { ...structuredClone(realPkg), version: "1.8.0" };
  assert.ok(listedPlugin().versions.some((entry) => entry.version === existingNpmPkg.version));
  assert.throws(
    () => addVersion(realIndex, existingNpmPkg, PUBLISH_TIME),
    /already lists dsh-quick-switcher@1\.8\.0; refusing to overwrite a published version/,
  );
  assert.deepEqual(realIndex, original);

  const existingGitPkg = { ...structuredClone(realPkg), version: "1.6.0" };
  assert.ok(listedPlugin().versions.some((entry) => entry.version === existingGitPkg.version && entry.source.type === "git"));
  assert.throws(
    () => addVersion(realIndex, existingGitPkg, PUBLISH_TIME),
    /already lists dsh-quick-switcher@1\.6\.0; refusing to overwrite a published version/,
  );
  assert.deepEqual(realIndex, original);

  const dir = makeTempWorkspace(t, { pkg: existingNpmPkg });
  const target = join(dir, "market", "index.json");
  const before = readFileSync(target);
  assert.throws(
    () => runCli([], { env: { MARKET_PUBLISH_TIME: PUBLISH_TIME_TEXT }, root: dir, stdout: () => {} }),
    /refusing to overwrite a published version/,
  );
  assert.deepEqual(readFileSync(target), before);
  assert.equal(readFileSync(indexPath, "utf8"), originalIndexText);
});

test("appending a version preserves every legacy git and npm entry verbatim", () => {
  const original = structuredClone(realIndex);
  const beforePlugin = listedPlugin();
  const next = addVersion(realIndex, pkgNext, PUBLISH_TIME);
  assert.deepEqual(realIndex, original);

  const afterPlugin = listedPlugin(next);
  assert.deepEqual(afterPlugin.versions.slice(1), beforePlugin.versions);
  assert.equal(JSON.stringify(afterPlugin.versions.slice(1)), JSON.stringify(beforePlugin.versions));
  assert.deepEqual(afterPlugin.versions[0], createVersionEntry(pkgNext, PUBLISH_TIME));
  assert.deepEqual(
    afterPlugin.versions.map((entry) => [entry.version, entry.source.type]),
    [[pkgNext.version, "npm"], ...beforePlugin.versions.map((entry) => [entry.version, entry.source.type])],
  );
  const sourceTypes = new Set(beforePlugin.versions.map((entry) => entry.source.type));
  assert.ok(sourceTypes.has("git"));
  assert.ok(sourceTypes.has("npm"));
  assert.deepEqual(afterPlugin.description, PLUGIN_TEMPLATE.description);

  const otherPlugin = structuredClone(beforePlugin);
  otherPlugin.name = "other-plugin";
  const withOther = { ...structuredClone(realIndex), plugins: [otherPlugin, ...structuredClone(realIndex.plugins)] };
  const withOtherNext = addVersion(withOther, pkgNext, PUBLISH_TIME);
  assert.equal(withOtherNext.plugins[0].name, otherPlugin.name);
  assert.deepEqual(withOtherNext.plugins[0], otherPlugin);
  assert.equal(withOtherNext.plugins[1].name, realPkg.name);
});

test("bilingual templates cover Plugins sub-pages and ?? workspace records in generated listings", () => {
  const { en, zh } = PLUGIN_TEMPLATE.description;
  assert.match(en, /sub-pages inside Plugins/);
  assert.match(en, /side question records across every workspace/);
  assert.match(en, /from \?\?/);
  assert.match(en, /keeps running in the host with follow-ups/);
  assert.match(zh, /插件页的标签页/);
  assert.match(zh, /插件详情页/);
  assert.match(zh, /跨全部工作区回看侧问记录/);
  assert.match(zh, /用 \?\? /);
  assert.match(zh, /侧问与追问/);

  const generated = listedPlugin(addVersion(realIndex, pkgNext, PUBLISH_TIME));
  assert.deepEqual(generated.description, { en, zh });
});

test("package summary fits the npm budget and names Plugins sub-pages and ?? workspace records", () => {
  const description = realPkg.description;
  assert.equal(typeof description, "string");
  assert.ok(description.trim().length > 0);
  assert.ok(
    description.length <= 255,
    `package.json description is ${description.length} characters; npm surfaces truncate beyond 255`,
  );
  assert.match(description, /#/u, "package summary should name the # page trigger");
  assert.match(description, /Plugins/iu, "package summary should mention Plugins");
  assert.match(description, /sub[-\s]?pages?/iu, "package summary should mention Plugins sub-pages");
  assert.match(description, /\?\?/u, "package summary should name the ?? side-question records trigger");
  assert.match(description, /side[-\s]?questions?\s+records?/iu, "package summary should mention side-question records");
  assert.match(description, /workspaces?/iu, "package summary should mention the workspaces those records span");
});

test("README docs keep stable semantic markers for both new capabilities", () => {
  const readmeZh = readFileSync(join(root, "README.md"), "utf8");
  const readmeEn = readFileSync(join(root, "README.en.md"), "utf8");

  assert.ok(readmeZh.includes("`#`"), "README.md should document the # page trigger");
  assert.match(readmeZh, /插件详情页|插件子页|具体插件页|插件页的标签页/u, "README.md should describe Plugins sub-pages");
  assert.ok(readmeZh.includes("`??`"), "README.md should document the ?? side-question records trigger");
  assert.match(readmeZh, /侧问记录/u, "README.md should name side-question records");
  assert.match(readmeZh, /(?:跨|全部|所有|每个)工作区/u, "README.md should say the records span workspaces");

  assert.ok(readmeEn.includes("`#`"), "README.en.md should document the # page trigger");
  assert.match(readmeEn, /Plugins/u, "README.en.md should mention Plugins");
  assert.match(readmeEn, /sub[-\s]?pages?|plugin detail pages?|contributed tabs?/iu, "README.en.md should describe Plugins sub-pages");
  assert.ok(readmeEn.includes("`??`"), "README.en.md should document the ?? side-question records trigger");
  assert.match(readmeEn, /side[-\s]?question\s+records?/iu, "README.en.md should name side-question records");
  assert.match(readmeEn, /every\s+(?:openable\s+)?workspace|across\s+(?:all\s+|every\s+)?workspaces?/iu, "README.en.md should say the records span workspaces");
});

test("--check accepts the committed index without a publish time and never writes", (t) => {
  const before = readFileSync(indexPath);
  const lines = [];
  const parsed = runCli(["--check"], { env: {}, root, stdout: (line) => lines.push(line) });
  assert.deepEqual(lines, [`market/index.json lists ${realPkg.name}@${realPkg.version}`]);
  assert.equal(listedPlugin(parsed).versions.length, listedPlugin().versions.length);
  assert.deepEqual(readFileSync(indexPath), before);

  const env = { ...process.env };
  delete env.MARKET_PUBLISH_TIME;
  delete env.MARKET_SOURCE;
  const child = spawnSync(process.execPath, [scriptPath, "--check"], { cwd: root, env, encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);
  assert.ok(child.stdout.includes(`market/index.json lists ${realPkg.name}@${realPkg.version}`));
  assert.deepEqual(readFileSync(indexPath), before);

  const generated = addVersion(realIndex, pkgNext, PUBLISH_TIME);
  assert.doesNotThrow(() => checkIndex(generated, pkgNext));
  assert.doesNotThrow(() => checkIndex(realIndex, realPkg));
  assert.equal(readFileSync(indexPath, "utf8"), originalIndexText);
});

test("--check validates a temporary index read-only and reports missing versions", (t) => {
  const dir = makeTempWorkspace(t, { pkg: pkgNext });
  const target = join(dir, "market", "index.json");
  const before = readFileSync(target);
  assert.throws(
    () => runCli(["--check"], { env: {}, root: dir, stdout: () => {} }),
    new RegExp(`missing ${pkgNext.version.replaceAll(".", "\\.")}`),
  );
  assert.deepEqual(readFileSync(target), before);

  const generated = addVersion(JSON.parse(readFileSync(target, "utf8")), pkgNext, PUBLISH_TIME);
  writeFileSync(target, JSON.stringify(generated, null, 2) + "\n");
  const fixed = readFileSync(target);
  const lines = [];
  const parsed = runCli(["--check"], { env: { MARKET_PUBLISH_TIME: "unused-by-check" }, root: dir, stdout: (line) => lines.push(line) });
  assert.deepEqual(lines, [`market/index.json lists ${pkgNext.name}@${pkgNext.version}`]);
  assert.equal(listedPlugin(parsed).versions[0].version, pkgNext.version);
  assert.deepEqual(readFileSync(target), fixed);

  const broken = structuredClone(generated);
  listedPlugin(broken).versions[0].publishTimestamp = 0;
  writeFileSync(target, JSON.stringify(broken, null, 2) + "\n");
  const brokenBytes = readFileSync(target);
  assert.throws(
    () => runCli(["--check"], { env: {}, root: dir, stdout: () => {} }),
    /invalid publishTimestamp/,
  );
  assert.deepEqual(readFileSync(target), brokenBytes);
});

test("--check rejects missing entries and malformed format-1 records", () => {
  assert.throws(
    () => checkIndex(realIndex, pkgNext),
    new RegExp(`missing ${pkgNext.version.replaceAll(".", "\\.")}`),
  );
  assert.throws(() => checkIndex(realIndex, { ...realPkg, name: "other-plugin" }), /does not list other-plugin/);

  const badFormat = structuredClone(realIndex);
  badFormat.format = 2;
  assert.throws(() => checkIndex(badFormat, currentPkg()), /format/);

  const fractional = structuredClone(realIndex);
  currentRawVersion(fractional).publishTimestamp += 0.5;
  assert.throws(() => checkIndex(fractional, currentPkg()), /publishTimestamp/);

  const zero = structuredClone(realIndex);
  currentRawVersion(zero).publishTimestamp = 0;
  assert.throws(() => checkIndex(zero, currentPkg()), /invalid publishTimestamp/);

  const noDescription = structuredClone(realIndex);
  delete listedPlugin(noDescription).description;
  assert.throws(() => checkIndex(noDescription, currentPkg()), /does not match the generator template/);
});

test("--check confines git pins to legacy versions and requires a plain npm current record", () => {
  const legacyGit = listedPlugin().versions.find((entry) => entry.version === "1.6.0");
  assert.equal(legacyGit.source.type, "git");

  const gitCurrent = structuredClone(realIndex);
  currentRawVersion(gitCurrent).source = structuredClone(legacyGit.source);
  assert.throws(
    () => checkIndex(gitCurrent, currentPkg()),
    /uses a git source for .*releases from 1\.7\.0 onward must install from npm/,
  );

  const gitNpmEra = structuredClone(realIndex);
  const npmEraEntry = listedPlugin(gitNpmEra).versions.find((entry) => entry.version === "1.7.0");
  assert.equal(npmEraEntry.source.type, "npm");
  npmEraEntry.source = structuredClone(legacyGit.source);
  assert.throws(
    () => checkIndex(gitNpmEra, currentPkg()),
    /uses a git source for .*@1\.7\.0; releases from 1\.7\.0 onward must install from npm/,
  );

  const registry = structuredClone(realIndex);
  currentRawVersion(registry).source = { type: "npm", registry: "https://registry.npmjs.org" };
  assert.throws(() => checkIndex(registry, currentPkg()), /must be a plain npm source/);

  const engines = structuredClone(realIndex);
  currentRawVersion(engines).engines = { dsh: ">=9.0.0" };
  assert.throws(() => checkIndex(engines, currentPkg()), /must be a plain npm source/);

  const unknownPin = structuredClone(realIndex);
  listedPlugin(unknownPin).versions.find((entry) => entry.version === "1.6.0").source.commit = "0".repeat(40);
  assert.throws(
    () => checkIndex(unknownPin, currentPkg()),
    /pins 1\.6\.0 to unknown commit 0{40}/,
  );
});

test("--check rejects timestamp drift and non-canonical version order", () => {
  const npmEntry = listedPlugin().versions.find((entry) => entry.version === "1.7.0");
  const backwards = structuredClone(realIndex);
  listedPlugin(backwards).versions.find((entry) => entry.version === "1.6.0").publishTimestamp = npmEntry.publishTimestamp + 1000;
  assert.throws(
    () => checkIndex(backwards, currentPkg()),
    /listed .* after|published after 1\.7\.0|must not increase toward older versions/,
  );

  const sameSecond = structuredClone(realIndex);
  listedPlugin(sameSecond).versions.find((entry) => entry.version === "1.6.0").publishTimestamp = npmEntry.publishTimestamp;
  assert.doesNotThrow(() => checkIndex(sameSecond, currentPkg()));

  const unordered = structuredClone(realIndex);
  const versions = listedPlugin(unordered).versions;
  [versions[1], versions[2]] = [versions[2], versions[1]];
  assert.throws(() => checkIndex(unordered, currentPkg()), /ordered by descending SemVer precedence/);
});

test("--check accepts the fixed template and published legacy copy but rejects stale listing drift", () => {
  const legacyCopy = structuredClone(realIndex);
  listedPlugin(legacyCopy).description = structuredClone(LEGACY_PLUGIN_DESCRIPTIONS[0]);
  assert.doesNotThrow(() => checkIndex(legacyCopy, { ...structuredClone(realPkg), version: LEGACY_LISTING_VERSION }));

  const fixedCopy = structuredClone(realIndex);
  listedPlugin(fixedCopy).description = structuredClone(PLUGIN_TEMPLATE.description);
  assert.doesNotThrow(() => checkIndex(fixedCopy, currentPkg()));

  const stale = structuredClone(realIndex);
  listedPlugin(stale).description = { en: "Sessions and workspaces only.", zh: "只搜索会话与工作区。" };
  assert.throws(() => checkIndex(stale, currentPkg()), /does not match the generator template/);

  const halfUpdated = structuredClone(realIndex);
  listedPlugin(halfUpdated).description = {
    en: PLUGIN_TEMPLATE.description.en,
    zh: LEGACY_PLUGIN_DESCRIPTIONS[0].zh,
  };
  assert.throws(() => checkIndex(halfUpdated, currentPkg()), /does not match the generator template/);

  const keywordDrift = structuredClone(realIndex);
  listedPlugin(keywordDrift).metadata.keywords.push("fake capability");
  assert.throws(() => checkIndex(keywordDrift, currentPkg()), /does not match the generator template/);
});

test("--check requires the current template once package.json leaves the legacy release", () => {
  assert.notEqual(pkgNext.version, LEGACY_LISTING_VERSION);
  const generated = addVersion(realIndex, pkgNext, PUBLISH_TIME);
  assert.doesNotThrow(() => checkIndex(generated, pkgNext));

  const reverted = structuredClone(generated);
  listedPlugin(reverted).description = structuredClone(LEGACY_PLUGIN_DESCRIPTIONS[0]);
  assert.throws(() => checkIndex(reverted, pkgNext), /does not match the generator template/);

  const legacyAtBaseline = structuredClone(realIndex);
  listedPlugin(legacyAtBaseline).description = structuredClone(LEGACY_PLUGIN_DESCRIPTIONS[0]);
  assert.doesNotThrow(() => checkIndex(legacyAtBaseline, { ...structuredClone(realPkg), version: LEGACY_LISTING_VERSION }));
});
