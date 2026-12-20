// Service worker: makes the game installable and keeps it opening on a weak connection.
// - pages: network first, the last copy when offline
// - JS/CSS/3D models/pictures: served from the cache and refreshed in the background
// - /api, /socket.io, /uploads: never cached (always live data)
const CACHE = "bye-v1";
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/", "/manifest.webmanifest", "/icon-192.png"])).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || /^\/(api|socket\.io|uploads)\//.test(url.pathname)) return;
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put("/", copy)); return res; }).catch(() => caches.match("/")));
    return;
  }
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(req);
    const fresh = fetch(req).then((res) => { if (res.ok && res.type === "basic") c.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || fresh;
  }));
});
