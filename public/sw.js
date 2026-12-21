const version = "krik-1";
self.addEventListener("install", (e) =>
  e.waitUntil(
    caches
      .open(version)
      .then((c) =>
        c.addAll(["/", "/k.svg", "/app.webmanifest", "/stadium.jpg"]),
      )
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (
    url.origin !== location.origin ||
    url.pathname.startsWith("/api") ||
    e.request.method !== "GET"
  )
    return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(version);
      const key = e.request.mode === "navigate" ? "/" : e.request;
      const cached = await cache.match(key);
      if (cached && url.pathname.startsWith("/assets/")) return cached;
      try {
        const res = await fetch(e.request);
        if (res.ok) await cache.put(key, res.clone());
        return res;
      } catch {
        return cached || Response.error();
      }
    })(),
  );
});
