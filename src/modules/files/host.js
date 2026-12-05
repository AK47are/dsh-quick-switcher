/**
 * Host half of the file mode: ask git which candidates a repository ignores.
 *
 * DSH's file search never reads `.gitignore`, so the list cannot know which
 * candidates a repository treats as noise without asking git itself. This route
 * only answers that question; it never writes a file and never lists anything.
 *
 * The candidates travel on stdin and come back NUL-separated, so a path with a
 * space or a newline stays one path on both sides. A repository that git cannot
 * read is reported as a failure rather than as "nothing is ignored", because
 * the client must not hide rows on a broken answer.
 */
import { spawn } from "node:child_process";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { isSameOrigin, messageOf, readJsonBody, sendJson } from "../../core/host/http.js";
import { defineHostModule } from "../../core/host/module.js";
import { IGNORED_PATH, MAX_IGNORE_PATHS, MAX_PATH_CHARS } from "./shared.js";

/** The candidates of one query fit comfortably; larger bodies are malformed. */
const MAX_BODY_BYTES = 262144;

/** git answers from local repository state, so a slow answer is a broken one. */
const GIT_TIMEOUT_MS = 5000;

/** git echoes the paths it was given; this only unifies the separator. */
function normalizePath(path) {
  return String(path ?? "").replace(/\\/g, "/");
}

/**
 * Normalize one candidate against the session working directory.
 *
 * The Host search can return an absolute path or a path with `..` when the
 * query itself used one, and both are still inside the workspace. Resolve the
 * candidate first, reject anything that escapes the directory, then hand git
 * the workspace-relative spelling it expects.
 */
function workspaceRelative(cwd, path) {
  if (typeof path !== "string" || path === "" || path.length > MAX_PATH_CHARS) {
    return null;
  }
  if (path.includes("\u0000")) return null;
  const root = resolve(cwd);
  const target = resolve(root, normalizePath(path));
  const candidate = relative(root, target);
  if (
    candidate === "" ||
    candidate === ".." ||
    candidate.startsWith(`..${sep}`) ||
    isAbsolute(candidate)
  ) {
    return null;
  }
  return normalizePath(candidate);
}

/**
 * Run git over the candidates and resolve the ignored subset.
 *
 * git exits 0 when at least one path is ignored, 1 when none is, and anything
 * else when the repository or the binary is unavailable. Only the paths that
 * were asked about come back, so a future git that echoes extra context cannot
 * widen the answer.
 */
function ignoredCandidates(cwd, paths, signal) {
  return new Promise((resolveAnswer) => {
    if (signal?.aborted === true) {
      resolveAnswer({ ok: false, code: "aborted", message: "the request closed" });
      return;
    }
    let child;
    try {
      child = spawn("git", ["check-ignore", "-z", "--stdin"], {
        cwd,
        windowsHide: true,
      });
    } catch (error) {
      resolveAnswer({ ok: false, code: "git-missing", message: messageOf(error) });
      return;
    }
    const output = [];
    const errors = [];
    let settled = false;
    let onAbort = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (onAbort !== null) signal?.removeEventListener?.("abort", onAbort);
      resolveAnswer(value);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ ok: false, code: "timeout", message: "git did not answer in time" });
    }, GIT_TIMEOUT_MS);
    onAbort = () => {
      child.kill();
      finish({ ok: false, code: "aborted", message: "the request closed" });
    };
    signal?.addEventListener?.("abort", onAbort, { once: true });
    child.on("error", (error) =>
      finish({ ok: false, code: "git-missing", message: messageOf(error) }),
    );
    child.stdout.on("data", (chunk) => output.push(chunk));
    child.stderr.on("data", (chunk) => errors.push(chunk));
    child.on("close", (code) => {
      if (code === 1) {
        finish({ ok: true, ignored: [] });
        return;
      }
      if (code !== 0) {
        const message = Buffer.concat(errors).toString("utf8").trim();
        finish({
          ok: false,
          code: message.includes("not a git repository") ? "no-git" : "git-failed",
          message: message.slice(0, 200),
        });
        return;
      }
      const asked = new Set(paths.map(normalizePath));
      const ignored = [];
      for (const item of Buffer.concat(output).toString("utf8").split("\u0000")) {
        const normalized = normalizePath(item);
        if (normalized !== "" && asked.has(normalized)) ignored.push(normalized);
      }
      finish({ ok: true, ignored });
    });
    // git can exit before stdin is drained; the close handler owns the answer.
    child.stdin.on("error", () => {});
    child.stdin.end(`${paths.map(normalizePath).join("\u0000")}\u0000`);
  });
}

/** POST /dsh-quick-switcher/files/ignored with `{ sessionId, paths }` */
async function ignoredRoute(api, request, response) {
  if (request.method !== "POST") {
    return sendJson(response, 405, { error: "POST required" }, { allow: "POST" });
  }
  if (!isSameOrigin(request)) return sendJson(response, 403, { error: "untrusted origin" });

  let body;
  try {
    body = await readJsonBody(request, MAX_BODY_BYTES);
  } catch (error) {
    const status = typeof error?.status === "number" ? error.status : 400;
    return sendJson(response, status, { error: messageOf(error) });
  }

  const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
  const rawPaths = Array.isArray(body?.paths) ? body.paths : [];
  if (sessionId === "" || rawPaths.length === 0 || rawPaths.length > MAX_IGNORE_PATHS) {
    return sendJson(response, 400, {
      ok: false,
      code: "invalid",
      message: "paths must be a non-empty array of workspace-relative paths",
    });
  }

  const agent =
    typeof api.agents?.get === "function" ? api.agents.get(sessionId) : undefined;
  if (agent === undefined || agent === null) {
    return sendJson(response, 404, {
      ok: false,
      code: "no-session",
      message: "the session is not live",
    });
  }
  const workingDirectory =
    typeof api.get === "function" ? api.get("workingDirectory") : undefined;
  if (workingDirectory === undefined || typeof workingDirectory.ensure !== "function") {
    return sendJson(response, 200, {
      ok: false,
      code: "no-session",
      message: "the working directory service is unavailable",
    });
  }
  let cwd;
  try {
    cwd = await workingDirectory.ensure(agent);
  } catch (error) {
    return sendJson(response, 200, {
      ok: false,
      code: "no-session",
      message: messageOf(error),
    });
  }
  const paths = [];
  for (const path of rawPaths) {
    const normalized = workspaceRelative(cwd, path);
    if (normalized === null) {
      return sendJson(response, 400, {
        ok: false,
        code: "invalid",
        message: "paths must stay inside the workspace",
      });
    }
    paths.push(normalized);
  }

  const controller = new AbortController();
  const onClose = () => controller.abort();
  request.on("close", onClose);
  try {
    return sendJson(response, 200, await ignoredCandidates(cwd, paths, controller.signal));
  } finally {
    request.off?.("close", onClose);
  }
}

export default defineHostModule("files", (api) => ({
  routes: [
    {
      path: IGNORED_PATH,
      handler: (request, response) => ignoredRoute(api, request, response),
    },
  ],
}));
