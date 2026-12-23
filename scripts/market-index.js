/* Regenerate market/index.json, the format-1 plugin index a DSH Discover tab
 * reads to list and install this bundle. Releases are published to npm only, so
 * every generated version entry is an npm source stamped with the publish time
 * the caller read from npm. The script appends one new version per release,
 * refuses to replace a version already in the index, and validates the whole
 * document with the same package DSH itself uses before writing it. */

import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import { parseMarketIndex } from "@deepseek-ai/dsh-plugin-market-index";

const repositoryRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repoUrl = "https://github.com/AK47are/dsh-quick-switcher";
// Relative icon references resolve against this URL, so it must match the
// address users add to Discover. The main branch is the only published one.
const indexUrl = "https://raw.githubusercontent.com/AK47are/dsh-quick-switcher/main/market/index.json";
// The format-1 validator accepts publishTimestamp in [0, 10^11); a real npm
// release time is positive and must stay below the same exclusive bound.
const MAX_PUBLISH_TIMESTAMP = 1e11;
// ADR 0044 restored npm as the install source from 1.7.0 onward. Older git
// entries remain readable history and are never generated or converted.
const NPM_ONLY_SINCE = [1, 7, 0];
const PUBLISH_TIME_HINT = "npm view dsh-quick-switcher time --json";

export const PLUGIN_TEMPLATE = {
  title: { en: "Quick switcher", zh: "快速切换器" },
  description: {
    en: "One search surface for sessions, workspaces, opening or creating a workspace from a directory path, commands, input history, main panels and sub-pages inside Plugins, workspace file previews, archived sessions, a side question that keeps running in the host with follow-ups, and side question records across every workspace from ??.",
    zh: "统一搜索入口：切换会话、浏览工作区、按路径打开或创建工作区、运行命令、回填输入历史、跳到主面板或插件页的标签页与具体插件详情页、预览工作区文件、找回已归档会话，还能就当前会话侧问与追问，答案在宿主后台继续生成，并用 ?? 跨全部工作区回看侧问记录。",
  },
  icon: "../icon.svg",
  author: "AK47are",
  homepage: "https://github.com/AK47are/dsh-quick-switcher#readme",
  repository: { url: "https://github.com/AK47are/dsh-quick-switcher" },
  metadata: { category: "ui", keywords: ["search", "session", "command palette", "workspace", "side question", "file search"] },
};

/* Plugin-level descriptions are shared by every listed version. This is the
 * exact 1.8.0 listing carried by the committed index before the template was
 * corrected. It is accepted only while package.json still names 1.8.0, so a
 * later version cannot quietly fall back to the old text; any other drift from
 * the template fails --check. */
export const LEGACY_LISTING_VERSION = "1.8.0";
export const LEGACY_PLUGIN_DESCRIPTIONS = [
  {
    en: "One search surface for sessions, workspaces, opening or creating a workspace from a directory path, commands, input history, main panels, workspace file previews, archived sessions, a side question that keeps running in the host with follow-ups, and side question records across every workspace from ??.",
    zh: "统一搜索入口：切换会话、浏览工作区、按路径打开或创建工作区、运行命令、回填输入历史、跳到主面板、预览工作区文件、找回已归档会话，还能就当前会话侧问与追问，答案在宿主后台继续生成，并用 ?? 跨全部工作区回看侧问记录。",
  },
];

function emptyIndex() {
  return {
    format: 1,
    title: { en: "Quick switcher", zh: "快速切换器" },
    description: {
      en: "Community plugin index for dsh-quick-switcher.",
      zh: "dsh-quick-switcher 的插件索引。",
    },
    metadata: {
      categories: { ui: { title: { en: "Interface", zh: "界面" } } },
    },
    plugins: [],
  };
}

function readIndex(indexPath) {
  return existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, "utf8")) : emptyIndex();
}

function isPublishTimestamp(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value < MAX_PUBLISH_TIMESTAMP;
}

/**
 * Read the npm publish time supplied by the release caller. Runtime clocks and
 * git commit times are deliberately not consulted: npm is the only source of
 * truth for when the package became available. Returns whole Unix seconds.
 */
export function parsePublishTimestamp(raw) {
  if (raw === undefined) {
    throw new Error(`MARKET_PUBLISH_TIME is required: set it to the npm publish time in Unix seconds (from ${PUBLISH_TIME_HINT})`);
  }
  if (typeof raw !== "string") {
    throw new Error("MARKET_PUBLISH_TIME must be supplied as a string of Unix seconds");
  }
  const text = raw.trim();
  const timestamp = /^\d+$/u.test(text) ? Number(text) : Number.NaN;
  if (!isPublishTimestamp(timestamp)) {
    throw new Error(
      `MARKET_PUBLISH_TIME must be a positive integer number of Unix seconds below 1e11; got ${JSON.stringify(raw)}`,
    );
  }
  return timestamp;
}

/**
 * Releases are published to npm only, so generation defaults to and only
 * supports npm. An explicit npm choice remains accepted; any other value fails
 * loudly instead of silently writing an npm entry or reviving git pins.
 */
export function resolveMarketSource(env = {}) {
  const requested = env.MARKET_SOURCE;
  if (requested === undefined || requested === "" || requested === "npm") {
    return { type: "npm" };
  }
  throw new Error(
    `MARKET_SOURCE=${JSON.stringify(requested)} is not supported: only npm releases are published, so the generator no longer creates git-pinned entries`,
  );
}

/** Build the generated version record from package metadata and the supplied time. */
export function createVersionEntry(pkg, publishTimestamp) {
  if (!isPublishTimestamp(publishTimestamp)) {
    throw new Error("publishTimestamp must be a positive integer number of Unix seconds below 1e11");
  }
  return {
    version: pkg.version,
    publishTimestamp,
    source: { type: "npm" },
    engines: pkg.engines?.dsh === undefined ? {} : { dsh: pkg.engines.dsh },
  };
}

/**
 * Sort versions by descending SemVer precedence using the validator itself:
 * parseMarketIndex returns each plugin's versions already ordered, so read the
 * order back instead of reimplementing SemVer comparison. Returns a new index
 * and leaves the input untouched.
 */
function sortVersions(index, name) {
  const parsed = parseMarketIndex(index, indexUrl);
  const parsedEntry = parsed.plugins.find((entry) => entry.name === name);
  if (parsedEntry === undefined) return index;
  const order = new Map(parsedEntry.versions.map((entry, position) => [entry.version, position]));
  return {
    ...index,
    plugins: index.plugins.map((entry) => {
      if (entry.name !== name) return entry;
      return {
        ...entry,
        versions: [...entry.versions].sort((left, right) => order.get(left.version) - order.get(right.version)),
      };
    }),
  };
}

/**
 * Append the package's current version as an npm entry. The index must already
 * be structurally valid, the requested version must not be listed yet, and the
 * returned index is validated again before the caller writes it. Existing
 * version entries and other plugins pass through verbatim, and the input index
 * is never mutated.
 */
export function addVersion(index, pkg, publishTimestamp) {
  parseMarketIndex(index, indexUrl);
  if (!isPublishTimestamp(publishTimestamp)) {
    throw new Error("publishTimestamp must be a positive integer number of Unix seconds below 1e11");
  }
  const next = structuredClone(index);
  const existing = next.plugins.find((entry) => entry.name === pkg.name);
  if (existing?.versions.some((entry) => entry.version === pkg.version)) {
    throw new Error(
      `market/index.json already lists ${pkg.name}@${pkg.version}; refusing to overwrite a published version. Publish a higher version in package.json before generating its entry.`,
    );
  }
  const updatedPlugin = {
    name: pkg.name,
    ...structuredClone(PLUGIN_TEMPLATE),
    versions: [...(existing?.versions ?? []), createVersionEntry(pkg, publishTimestamp)],
  };
  next.plugins = existing === undefined
    ? [...next.plugins, updatedPlugin]
    : next.plugins.map((entry) => (entry.name === pkg.name ? updatedPlugin : entry));
  return sortVersions(next, pkg.name);
}

function isNpmOnlyVersion(version) {
  const [major, minor, patch] = version.split(/[.+-]/u, 3).map(Number);
  if (major !== NPM_ONLY_SINCE[0]) return major > NPM_ONLY_SINCE[0];
  if (minor !== NPM_ONLY_SINCE[1]) return minor > NPM_ONLY_SINCE[1];
  return patch >= NPM_ONLY_SINCE[2];
}

function assertGitPin(version) {
  const source = version?.source;
  if (source?.type !== "git") return;
  const commit = source.commit;
  if (typeof commit !== "string" || !/^[0-9a-f]{40}$/iu.test(commit)) {
    throw new Error(`market/index.json has an invalid git pin for ${version.version}`);
  }
  if (source.url !== repoUrl) {
    throw new Error(`market/index.json pins ${version.version} to an unexpected repository ${JSON.stringify(source.url)}`);
  }
  try {
    execFileSync("git", ["cat-file", "-e", `${commit}^{commit}`], {
      cwd: repositoryRoot,
      stdio: "ignore",
    });
  } catch {
    throw new Error(`market/index.json pins ${version.version} to unknown commit ${commit}`);
  }
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", commit, "HEAD"], {
      cwd: repositoryRoot,
      stdio: "ignore",
    });
  } catch {
    throw new Error(
      `market/index.json pins ${version.version} to a commit that is not an ancestor of HEAD`,
    );
  }
}

function assertRawVersionOrder(rawVersions, parsedVersions, name) {
  const isCanonical = rawVersions.length === parsedVersions.length
    && rawVersions.every((entry, position) => entry.version === parsedVersions[position].version);
  if (!isCanonical) {
    throw new Error(`market/index.json versions for ${name} must be ordered by descending SemVer precedence`);
  }
}

function assertPluginListing(rawPlugin, pkg) {
  const isLegacyListingRelease = pkg.version === LEGACY_LISTING_VERSION;
  const candidates = isLegacyListingRelease
    ? [PLUGIN_TEMPLATE.description, ...LEGACY_PLUGIN_DESCRIPTIONS]
    : [PLUGIN_TEMPLATE.description];
  const matchesTemplate = candidates.some((description) => {
    const expected = {
      name: rawPlugin.name,
      ...structuredClone(PLUGIN_TEMPLATE),
      description: structuredClone(description),
      versions: rawPlugin.versions,
    };
    return isDeepStrictEqual(rawPlugin, expected);
  });
  if (!matchesTemplate) {
    throw new Error(
      `market/index.json plugin listing for ${rawPlugin.name} does not match the generator template; update the template and regenerate the index for the next npm release instead of editing the listing by hand`,
    );
  }
}

/**
 * Validate the committed index without network access. The DSH validator owns
 * format-1 structure. On top of it this checks what the release process relies
 * on: the current version exists as the exact plain npm record the generator
 * would write, every publishTimestamp is positive Unix seconds that do not run
 * backwards toward older versions, versions are stored in validator order,
 * legacy git pins stay reachable ancestors and are confined to pre-npm
 * versions, and the plugin listing matches the current template, with the
 * frozen 1.8.0 copy accepted only while package.json still names 1.8.0.
 */
export function checkIndex(index, pkg, { verifyGitPin = assertGitPin } = {}) {
  const parsed = parseMarketIndex(index, indexUrl);
  const entry = parsed.plugins.find((candidate) => candidate.name === pkg.name);
  if (entry === undefined) {
    throw new Error(`market/index.json does not list ${pkg.name}`);
  }
  const version = entry.versions.find((candidate) => candidate.version === pkg.version);
  if (version === undefined) {
    throw new Error(`market/index.json is missing ${pkg.version}; run npm run market`);
  }
  const rawEntry = index.plugins.find((candidate) => candidate.name === pkg.name);
  assertRawVersionOrder(rawEntry.versions, entry.versions, pkg.name);
  for (const listed of rawEntry.versions) {
    if (!isPublishTimestamp(listed.publishTimestamp)) {
      throw new Error(
        `market/index.json has an invalid publishTimestamp for ${pkg.name}@${listed.version}; expected positive Unix seconds`,
      );
    }
  }
  for (let position = 1; position < rawEntry.versions.length; position += 1) {
    const newer = rawEntry.versions[position - 1];
    const older = rawEntry.versions[position];
    if (older.publishTimestamp > newer.publishTimestamp) {
      throw new Error(
        `market/index.json lists ${pkg.name}@${older.version} published after ${newer.version}; publishTimestamp must not increase toward older versions`,
      );
    }
  }
  assertPluginListing(rawEntry, pkg);
  for (const listed of rawEntry.versions) {
    if (listed.source.type !== "git") continue;
    if (isNpmOnlyVersion(listed.version)) {
      throw new Error(
        `market/index.json uses a git source for ${pkg.name}@${listed.version}; releases from 1.7.0 onward must install from npm`,
      );
    }
    verifyGitPin(listed);
  }
  const rawCurrent = rawEntry.versions.find((candidate) => candidate.version === pkg.version);
  const expectedCurrent = createVersionEntry(pkg, rawCurrent.publishTimestamp);
  if (!isDeepStrictEqual(rawCurrent, expectedCurrent)) {
    throw new Error(
      `market/index.json entry for ${pkg.name}@${pkg.version} must be a plain npm source with the current DSH engine range; regenerate it for the next release`,
    );
  }
  return parsed;
}

/**
 * Run the command line entry point. Generation validates the environment and
 * the existing index before its single write; --check only reads. Everything
 * is injectable so tests can drive temporary directories without touching the
 * committed index.
 */
export function runCli(argv = [], { env = process.env, root = repositoryRoot, stdout = console.log } = {}) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const indexPath = join(root, "market", "index.json");
  if (argv.includes("--check")) {
    // Validate the committed document itself: injecting the current version
    // before checking would make a stale index pass, which is the one failure
    // this mode exists to catch.
    const parsed = checkIndex(readIndex(indexPath), pkg);
    stdout(`market/index.json lists ${pkg.name}@${pkg.version}`);
    return parsed;
  }
  resolveMarketSource(env);
  const publishTimestamp = parsePublishTimestamp(env.MARKET_PUBLISH_TIME);
  const next = addVersion(readIndex(indexPath), pkg, publishTimestamp);
  writeFileSync(indexPath, JSON.stringify(next, null, 2) + "\n");
  stdout(`market/index.json written for ${pkg.name}@${pkg.version}`);
  return next;
}

function isMainModule() {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  try {
    runCli(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
