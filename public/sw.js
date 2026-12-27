/* Runlore service worker: keeps the app shell available so the installed app
   opens instantly and still opens offline. It never touches account data:
   /api, /auth and /webhooks always go straight to the network. */
const CACHE = "runlore-shell-v2";
const MAX_ENTRIES = 80;
const FINGERPRINTED = /\.[a-f\d]{12}\.(?:js|css)$/;
const STATIC = /\.(?:js|css|svg|png|webmanifest|mjs)$/;
const VENDOR = /^\/vendor\/[\w.-]+\.mjs$/;

self.addEventListener("install", () => self.skipWaiting());

// Show a notification for a new run. The page posts the details after a
// background sync finds an activity the user has not seen yet.
self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type !== "notify-new-run") return;
  event.waitUntil(self.registration.showNotification(data.title || "New run", {
    body: data.body || "",
    icon: "/brand/icon-192.png",
    badge: "/brand/icon-192.png",
    tag: data.tag || "new-run",
    data: { activityId: data.activityId || "" }
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const targets = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of targets) if ("focus" in client) { await client.focus(); return; }
    if (self.clients.openWindow) await self.clients.openWindow("/");
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

async function store(request, response) {
  if (!response || response.status !== 200 || response.type !== "basic") return;
  const cache = await caches.open(CACHE);
  await cache.put(request, response.clone());
  // Old fingerprinted files from earlier deploys fall off the end.
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) await cache.delete(key);
}

async function networkFirst(request, fallbackKey) {
  try {
    const response = await fetch(request);
    await store(fallbackKey || request, response);
    return response;
  } catch (error) {
    const cached = await caches.match(fallbackKey || request);
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  await store(request, response);
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (/^\/(?:api|auth|webhooks)\//.test(url.pathname)) return;
  // The dashboard is one page: any in-app navigation falls back to the saved shell.
  if (request.mode === "navigate") {
    if (url.pathname === "/" || url.pathname === "/index.html") event.respondWith(networkFirst(request, "/"));
    return;
  }
  // PDF.js is a 1.7 MB library loaded only when a runner imports a plan. It is
  // immutable and versioned by path, so a cached copy is always correct.
  if (VENDOR.test(url.pathname)) { event.respondWith(cacheFirst(request)); return; }
  if (!STATIC.test(url.pathname) || url.pathname === "/sw.js") return;
  event.respondWith(FINGERPRINTED.test(url.pathname) ? cacheFirst(request) : networkFirst(request));
});
