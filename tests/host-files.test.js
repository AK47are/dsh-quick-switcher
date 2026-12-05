import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import hostModule from "../src/modules/files/host.js";
import { IGNORED_PATH } from "../src/modules/files/shared.js";

const SESSION = "s1";

/** The route shells out to git, so the suite skips where git is absent. */
function gitAvailable() {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const HAS_GIT = gitAvailable();

function createRoutes({ cwd, hasAgent = true } = {}) {
  const routes = new Map();
  const workingDirectory = {
    async ensure() {
      return cwd;
    },
  };
  const api = {
    id: "files",
    webServer: {
      register({ path, handler }) {
        routes.set(path, handler);
        return () => routes.delete(path);
      },
    },
    agents: {
      get: (sessionId) => (hasAgent && sessionId === SESSION ? { id: sessionId } : undefined),
    },
    llm: {},
    sessionController: {},
    get: (name) => (name === "workingDirectory" ? workingDirectory : undefined),
    workingDirectory,
    on: () => () => {},
    effect: (callback) => {
      const dispose = callback();
      return typeof dispose === "function" ? dispose : () => {};
    },
    log: { info() {}, warn() {}, error() {} },
  };
  const spec = hostModule.setup(api);
  for (const route of spec.routes) routes.set(route.path, route.handler);
  return routes;
}

function createRequest({ method = "POST", headers = {} } = {}) {
  const request = new EventEmitter();
  request.method = method;
  request.url = IGNORED_PATH;
  request.headers = {
    host: "127.0.0.1:3080",
    origin: "http://127.0.0.1:3080",
    ...headers,
  };
  request.destroy = () => {};
  return request;
}

function createResponse() {
  const response = new EventEmitter();
  response.status = 0;
  response.headers = {};
  response.chunks = [];
  response.writeHead = (status, headers) => {
    response.status = status;
    response.headers = headers;
  };
  response.end = (chunk) => {
    if (typeof chunk === "string") response.chunks.push(chunk);
  };
  return response;
}

async function send(handler, { method = "POST", headers, body } = {}) {
  const request = createRequest({ method, headers });
  const response = createResponse();
  const pending = handler(request, response);
  if (body !== undefined) request.emit("data", Buffer.from(JSON.stringify(body)));
  request.emit("end");
  await pending;
  const text = response.chunks.join("");
  return { response, body: text === "" ? null : JSON.parse(text) };
}

async function withRepo(fn) {
  const root = await mkdtemp(join(tmpdir(), "dqs-files-git-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    await writeFile(join(root, ".gitignore"), "*.log\n");
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function withPlainDirectory(fn) {
  const root = await mkdtemp(join(tmpdir(), "dqs-files-plain-"));
  try {
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("the route answers the ignored subset and never edits the repository", { skip: !HAS_GIT }, async () => {
  await withRepo(async (root) => {
    const routes = createRoutes({ cwd: root });
    const { response, body } = await send(routes.get(IGNORED_PATH), {
      body: { sessionId: SESSION, paths: ["out.log", "notes.txt", "src/main.js"] },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(body, { ok: true, ignored: ["out.log"] });
    assert.equal(await readFile(join(root, ".gitignore"), "utf8"), "*.log\n");
  });
});

test("a workspace without a repository reports no-git", { skip: !HAS_GIT }, async () => {
  await withPlainDirectory(async (root) => {
    const routes = createRoutes({ cwd: root });
    const { response, body } = await send(routes.get(IGNORED_PATH), {
      body: { sessionId: SESSION, paths: ["notes.txt"] },
    });
    assert.equal(response.status, 200);
    assert.equal(body.ok, false);
    assert.equal(body.code, "no-git");
  });
});

test("a path outside the workspace is rejected before git runs", { skip: !HAS_GIT }, async () => {
  await withRepo(async (root) => {
    const routes = createRoutes({ cwd: root });
    const paths = ["../escape.js", "/abs/path.js", "a/../../b.js"];
    if (process.platform === "win32") paths.push("C:/abs/path.js");
    for (const path of paths) {
      const { response, body } = await send(routes.get(IGNORED_PATH), {
        body: { sessionId: SESSION, paths: [path] },
      });
      assert.equal(response.status, 400);
      assert.equal(body.code, "invalid");
    }
  });
});

test("absolute and .. candidates inside the workspace are accepted", { skip: !HAS_GIT }, async () => {
  await withRepo(async (root) => {
    const routes = createRoutes({ cwd: root });
    const { response, body } = await send(routes.get(IGNORED_PATH), {
      body: {
        sessionId: SESSION,
        paths: [join(root, "notes.txt"), "src/../notes.txt"],
      },
    });
    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
  });
});

test("an empty candidate list is a malformed request", { skip: !HAS_GIT }, async () => {
  await withRepo(async (root) => {
    const routes = createRoutes({ cwd: root });
    const { response, body } = await send(routes.get(IGNORED_PATH), {
      body: { sessionId: SESSION, paths: [] },
    });
    assert.equal(response.status, 400);
    assert.equal(body.code, "invalid");
  });
});

test("only POST from the page's own origin reaches the route", { skip: !HAS_GIT }, async () => {
  await withRepo(async (root) => {
    const routes = createRoutes({ cwd: root });
    const wrongMethod = await send(routes.get(IGNORED_PATH), {
      method: "GET",
      body: { sessionId: SESSION, paths: ["notes.txt"] },
    });
    assert.equal(wrongMethod.response.status, 405);

    const wrongOrigin = await send(routes.get(IGNORED_PATH), {
      headers: { origin: "https://example.com" },
      body: { sessionId: SESSION, paths: ["notes.txt"] },
    });
    assert.equal(wrongOrigin.response.status, 403);
  });
});

test("a session the host does not know is reported", { skip: !HAS_GIT }, async () => {
  await withRepo(async (root) => {
    const routes = createRoutes({ cwd: root, hasAgent: false });
    const { response, body } = await send(routes.get(IGNORED_PATH), {
      body: { sessionId: SESSION, paths: ["notes.txt"] },
    });
    assert.equal(response.status, 404);
    assert.equal(body.code, "no-session");
  });
});
