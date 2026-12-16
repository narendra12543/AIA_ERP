/* AVEN360 ERP Service Worker — Static Shell Only (Never caches /api/* or authenticated HTML) */
const STATIC_CACHE = "aven360-static-v1";
const STATIC_URLS = [
  "/icons/aven-icon-192.png",
  "/icons/aven-icon-512.png",
  "/icons/apple-touch-icon-180.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(STATIC_URLS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((k) => (k !== STATIC_CACHE ? caches.delete(k) : Promise.resolve()))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "AVEN_PURGE_AUTH_CACHES") {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const n = payload && payload.notification ? payload.notification : payload || {};
  const title = typeof n.title === "string" && n.title ? n.title : "AVEN360 Workspace";
  const body = typeof n.body === "string" && n.body ? n.body : "Open AVEN360 to view your update.";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icons/aven-icon-192.png",
      badge: "/icons/aven-icon-192.png",
      tag: (payload && payload.data && payload.data.category) || "aven360-alert",
      data: { url: "/" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification && event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientsArr) => {
      for (const client of clientsArr) {
        if ("focus" in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // NEVER cache API calls, PDFs, downloads, or authenticated page HTML
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/_next/data/") ||
    req.mode === "navigate"
  ) {
    return;
  }

  // Only serve cached icon/font static assets safely
  if (url.pathname.startsWith("/icons/") || url.pathname.startsWith("/_next/static/media/")) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((resp) => {
          if (resp && resp.status === 200 && resp.type === "basic") {
            const copy = resp.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return resp;
        });
      })
    );
  }
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const n = payload && payload.notification ? payload.notification : payload || {};
  const title = typeof n.title === "string" && n.title ? n.title : "AVEN360 Workspace";
  const body = typeof n.body === "string" && n.body ? n.body : "Open AVEN360 to view your update.";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icons/aven-icon-192.png",
      badge: "/icons/aven-icon-192.png",
      tag: (payload && payload.data && payload.data.category) || "aven360-alert",
      data: { url: "/" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification && event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientsArr) => {
      for (const client of clientsArr) {
        if ("focus" in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
