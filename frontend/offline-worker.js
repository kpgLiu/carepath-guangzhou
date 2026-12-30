// The production build prepends the version and integrity-pinned file list.
const prefix = "carepath-public-shell-";
const cacheName = prefix + version;
const publicPages = new Set(["/", "/phrases", "/card", "/guide", "/departments", "/conversation"]);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const requests = Object.entries(files).map(([path, integrity]) =>
      new Request(self.location.origin + path, {
        credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer", integrity,
      }));
    // A failed or mismatched deployment cannot replace the previous complete shell.
    const cache = await caches.open(cacheName);
    await cache.addAll(requests);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((key) => key.startsWith(prefix) && key !== cacheName);
    await Promise.all(old.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function cached(path) {
  return caches.match(self.location.origin + path, { cacheName }).catch(() => undefined);
}

async function page(request) {
  try {
    return await fetch(request);
  } catch (error) {
    const shell = await cached("/index.html");
    if (shell) return shell;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.url.includes("?")) return;
  const { origin, pathname } = new URL(request.url);
  if (origin !== self.location.origin) return;
  // Never store navigations, responses to API calls, or anything entered on a card.
  if (request.mode === "navigate" && publicPages.has(pathname.replace(/\/$/, "") || "/")) {
    event.respondWith(page(request));
  } else if (["script", "style"].includes(request.destination) && pathname.startsWith("/assets/") && files[pathname]) {
    event.respondWith(cached(pathname).then((asset) => asset || fetch(request)));
  }
});
