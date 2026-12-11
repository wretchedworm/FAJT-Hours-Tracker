const CACHE = "fajt-hours-v22";
const ASSETS = ["./", "./index.html", "./styles.css?v=10", "./app.js?v=28", "./calculations.js?v=20", "./operations.js?v=2", "./store.js?v=2", "./sync.js?v=22", "./config.js?v=19", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/apple-touch-icon.png"];
self.addEventListener("install", event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS))));
self.addEventListener("activate", event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))));
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  // Never intercept cross-origin traffic, auth redirects, or API sync routes.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;
  if (event.request.method !== "GET") return;
  event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
});
