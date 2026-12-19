const CACHE_NAME = "forsan-alfajr-v6";
const PRECACHE_URLS = [
  "/",
  "/manifest.webmanifest?pwa=3",
  "/pwa-192x192.png?pwa=3",
  "/pwa-512x512.png?pwa=3",
  "/pwa-maskable-512x512.png?pwa=3",
  "/apple-touch-icon.png?pwa=3",
  "/favicon.png?pwa=3",
  "/assets/aistudio/5810063434425504094_120_6cb7dc45.jpg",
];
const NAVIGATION_TIMEOUT_MS = 4500;

function isDevOrDynamicModuleRequest(url) {
  const { pathname, search } = url;
  return (
    pathname.startsWith("/src/") ||
    pathname.startsWith("/node_modules/") ||
    pathname.startsWith("/@") ||
    pathname.startsWith("/api/") ||
    search.includes("tsr-split=") ||
    search.includes("v=")
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isDevOrDynamicModuleRequest(url)) return;

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cached = (await caches.match(request)) || (await caches.match("/"));
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.ok && response.type === "basic") {
              const copy = response.clone();
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(request, copy))
                .catch(() => undefined);
            }
            return response;
          })
          .catch(() => cached);

        if (!cached) {
          return networkPromise;
        }

        const timeoutPromise = new Promise((resolve) => {
          setTimeout(() => resolve(cached), NAVIGATION_TIMEOUT_MS);
        });
        return Promise.race([networkPromise, timeoutPromise]);
      })(),
    );
    return;
  }

  const isStaticMediaOrManifest =
    url.pathname.startsWith("/assets/") ||
    url.pathname === "/manifest.webmanifest" ||
    /\.(?:png|jpg|jpeg|webp|svg|ico|woff2?)$/i.test(url.pathname);

  if (!isStaticMediaOrManifest) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(() => caches.match(request)),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(() => cached);
      return cached || networkFetch;
    }),
  );
});
