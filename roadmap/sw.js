/* Keeps the app's own page files, so it still opens when the network is slow or away.
   Nothing of a roadmap is kept here, and Google's own addresses are never touched. */
const CACHE = "roadmap-schedule-v2";
const SHELL = ["./", "google.js", "config.js", "manifest.webmanifest", "icon-192.png"];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// The newest copy from the network first; the kept copy only when the network does not answer.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const key = e.request.mode === "navigate" ? "./" : e.request;
  // Always asks the site whether its copy is still the newest, so a change shows on the next reload.
  e.respondWith(fetch(e.request.url, { cache: "no-cache", credentials: "same-origin" }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {}); }
    return res;
  }).catch(() => caches.match(key)));
});
