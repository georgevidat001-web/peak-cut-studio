const CACHE_NAME = "peak-cut-shell-v13";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./social.js",
  "./delete-account.html",
  "./delete-account.js",
  "./manifest.webmanifest",
  "./icons/peak-cut-192.png",
  "./icons/peak-cut-512.png",
].map((path) => new URL(path, self.registration.scope).href);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((cacheName) => cacheName.startsWith("peak-cut-shell-") && cacheName !== CACHE_NAME)
            .map((cacheName) => caches.delete(cacheName)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const requestUrl = new URL(request.url);
  if (request.method !== "GET" || requestUrl.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    const appEntry = new URL("./index.html", self.registration.scope).href;
    event.respondWith(
      fetch(request)
        .then((response) => (response.ok ? response : caches.match(appEntry)))
        .catch(() => caches.match(appEntry)),
    );
    return;
  }

  event.respondWith(caches.match(request).then((response) => response || fetch(request)));
});
