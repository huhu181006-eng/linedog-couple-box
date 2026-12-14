const CACHE_NAME = "linedog-love-v4.0-cf";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/styles.css",
  "/app.js",
  "/data.js",
  "/dogs-catalog.js",
  "/poster.js",
  "/qr.js",
  "/icon-192.png",
  "/icon-512.png",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  const lowerPath = url.pathname.toLowerCase();
  // 绝不拦截或缓存跨域、API、后台管理页与非 GET 请求
  if (
    event.request.method !== "GET" ||
    url.origin !== self.location.origin ||
    lowerPath.startsWith("/api/") ||
    lowerPath === "/admin" ||
    lowerPath.startsWith("/admin/") ||
    lowerPath.startsWith("/admin.")
  ) {
    return;
  }
  // 媒体动图采用缓存优先加速加载，页面代码采用网络优先确保实时更新
  if (url.pathname.includes("/assets/dogs/")) {
    event.respondWith(
      caches.match(event.request).then(
        (cached) =>
          cached ||
          fetch(event.request).then((resp) => {
            if (resp.ok) {
              const clone = resp.clone();
              caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
            }
            return resp;
          })
      )
    );
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((resp) => {
        if (resp.ok && url.origin === self.location.origin) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
        }
        return resp;
      })
      .catch(() =>
        caches.match(event.request).then((m) => m || (event.request.mode === "navigate" ? caches.match("/") : undefined))
      )
  );
});
