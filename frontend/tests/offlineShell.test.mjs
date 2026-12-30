import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "vite";

// Build the actual worker in memory. No test server, production output, browser
// profile, or network connection is needed for these lifecycle tests.
async function productionBuild(revision = "") {
  const result = await build({
    root: fileURLToPath(new URL("../", import.meta.url)),
    logLevel: "silent",
    build: { write: false, outDir: join(tmpdir(), "shell-" + randomUUID()) },
    plugins: revision ? [{
      name: "fixture-revision",
      transformIndexHtml: (html) => html.replace("</head>", `<!-- ${revision} --></head>`),
    }] : [],
  });
  return Object.fromEntries(result.output.map((entry) => [
    "/" + entry.fileName, entry.type === "chunk" ? entry.code : entry.source,
  ]));
}

const origin = "https://example.test";
const files = await productionBuild();

function worker(buildFiles, stores = new Map()) {
  const listeners = {};
  const state = { requests: [], activated: false, claimed: false, online: true, fetches: [] };
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      return {
        async addAll(requests) {
          const staged = new Map();
          for (const request of requests) {
            state.requests.push(request);
            const path = new URL(request.url).pathname;
            const bytes = buildFiles[path];
            if (request.integrity !== "sha256-" + createHash("sha256").update(bytes).digest("base64")) {
              throw new Error("Integrity mismatch");
            }
            staged.set(request.url, bytes);
          }
          stores.set(name, staged);
        },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
    async match(url, { cacheName }) { return stores.get(cacheName)?.get(url); },
  };
  runInNewContext(buildFiles["/carepath-sw.js"], {
    URL, Request, caches,
    self: {
      location: { origin },
      addEventListener(name, listener) { listeners[name] = listener; },
      async skipWaiting() { state.activated = true; },
      clients: { async claim() { state.claimed = true; } },
    },
    async fetch(request) {
      state.fetches.push(request.url);
      if (!state.online) throw new Error("Disconnected");
      return "online";
    },
  });
  return {
    state, stores,
    async dispatch(name) {
      let pending;
      listeners[name]({ waitUntil(task) { pending = task; } });
      await pending;
    },
    load(path, overrides = {}) {
      let result;
      const request = { url: new URL(path, origin).href, method: "GET", mode: "navigate", destination: "document", ...overrides };
      listeners.fetch({ request, respondWith(response) { result = response; } });
      return result;
    },
  };
}

test("install only integrity-pinned static assets fetched without credentials", async () => {
  const sw = worker(files);
  await sw.dispatch("install");
  const entries = sw.state.requests.map((request) => {
    assert.equal(request.credentials, "omit");
    assert.equal(request.redirect, "error");
    assert.equal(request.cache, "no-store");
    assert.equal(request.referrerPolicy, "no-referrer");
    assert.equal(new URL(request.url).origin, origin);
    return new URL(request.url).pathname;
  });
  assert.deepEqual(entries, Object.keys(files).filter((key) =>
    key === "/index.html" || /^\/assets\/[\w.-]+\.(css|js)$/.test(key)).sort());
  assert.ok(entries.some((key) => key.endsWith(".js")));
  assert.ok(entries.some((key) => key.endsWith(".css")));
});

test("public pages use network first, fall back to static shell and support offline assets", async () => {
  const sw = worker(files);
  await sw.dispatch("install");
  await sw.dispatch("activate");
  assert.equal(await sw.load("/card"), "online");
  sw.state.online = false;
  for (const page of ["/", "/card", "/guide", "/phrases", "/departments", "/conversation", "/phrases/"]) {
    assert.equal(await sw.load(page), files["/index.html"]);
  }
  for (const key of Object.keys(files).filter((name) => name.startsWith("/assets/"))) {
    const destination = key.endsWith(".js") ? "script" : "style";
    assert.equal(await sw.load(key, { mode: "cors", destination }), files[key]);
    assert.equal(sw.load(key + "?v=x", { mode: "cors", destination }), undefined);
  }
  assert.equal(sw.stores.size, 1);
  assert.equal([...sw.stores.values()][0].size, sw.state.requests.length);
});

test("API, private, cross-origin and query requests always bypass the worker", async () => {
  const sw = worker(files);
  for (const path of ["/api/v1/care/consult", "/api/v1/auth/session", "/api/admin/v1/ready",
    "/bookings", "/bookings/42", "/companions", "/assistance", "/api/v1/assistance", "/api/v1/assistance/unread",
    "/account", "/account/register", "/card?draft=1",
    "/card?", "/?foo", "/card/private", "/admin", "/index.html", "https://external.test/card"]) {
    assert.equal(sw.load(path), undefined);
  }
  assert.equal(sw.load("/card", { method: "POST" }), undefined);
  assert.equal(sw.load("/card", { mode: "cors" }), undefined);
  assert.equal(sw.load("/assets/secret.js", { destination: "script" }), undefined);
  assert.equal(sw.stores.size, 0);
  assert.deepEqual(sw.state.fetches, []);
});

test("a broken update keeps the previous worker intact, and deployments can roll back", async () => {
  const stores = new Map([["other-app", new Map()]]);
  const original = worker(files, stores);
  await original.dispatch("install");
  await original.dispatch("activate");
  const previous = [...stores.keys()].find((name) => name !== "other-app");
  const next = await productionBuild("next");
  const broken = worker({ ...next, "/index.html": "wrong revision" }, stores);
  await assert.rejects(broken.dispatch("install"), /Integrity mismatch/);
  assert.equal(broken.state.activated, false);
  original.state.online = false;
  assert.equal(await original.load("/phrases"), files["/index.html"]);
  const update = worker(next, stores);
  await update.dispatch("install");
  await update.dispatch("activate");
  assert.ok(update.state.activated && update.state.claimed);
  assert.ok(!stores.has(previous));
  assert.ok(stores.has("other-app"));
  update.state.online = false;
  assert.equal(await update.load("/guide"), next["/index.html"]);
  const rollback = worker(files, stores);
  await rollback.dispatch("install");
  await rollback.dispatch("activate");
  assert.ok(stores.has(previous) && stores.has("other-app"));
  assert.equal(stores.size, 2);
});
