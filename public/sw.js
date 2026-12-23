/* AVEN360 ERP Service Worker — Static Icons Only (Never caches /api/*, chunks, or HTML) */
const STATIC_CACHE = "aven360-static-v3";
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
    ).then(() => self.clients.claim()).then(() =>
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientsArr) => {
        for (const c of clientsArr) {
          c.postMessage({ type: "AVEN_SW_ACTIVATED", cacheVersion: STATIC_CACHE });
        }
      })
    )
  );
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
  const n = (payload && payload.notification) || payload || {};
  const data = (payload && payload.data) || {};
  const title = typeof n.title === "string" && n.title ? n.title : "AVEN360 Workspace";
  const body = typeof n.body === "string" && n.body ? n.body : "Open AVEN360 to view your update.";
  const tag = String(data.tag || n.tag || data.notifId || data.category || "aven360-alert");
  const linkView = typeof data.linkView === "string" ? data.linkView : "";
  const linkRef = typeof data.linkRef === "string" ? data.linkRef : "";
  const recordRef = typeof data.recordRef === "string" ? data.recordRef : "";
  const moduleName = typeof data.module === "string" ? data.module : "";
  const category = typeof data.category === "string" ? data.category : "general";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientsArr) => {
      const hasFocusedVisibleTab = clientsArr.some((c) => c.focused && c.visibilityState === "visible");
      if (hasFocusedVisibleTab) {
        // Active visible ERP tab shows compact foreground alert; avoid duplicate OS banner
        for (const c of clientsArr) {
          if (c.focused && c.visibilityState === "visible") {
            c.postMessage({
              type: "AVEN_FOREGROUND_PUSH",
              title,
              body,
              tag,
              linkView,
              linkRef,
              recordRef,
              module: moduleName,
              category,
            });
          }
        }
        return Promise.resolve();
      }
      return self.registration.showNotification(title, {
        body,
        icon: "/icons/aven-icon-192.png",
        badge: "/icons/aven-icon-192.png",
        tag,
        renotify: false,
        vibrate: [120, 60, 120],
        data: {
          url: linkView ? `/?view=${encodeURIComponent(linkView)}` : "/",
          linkView,
          linkRef,
          recordRef,
        },
      });
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const targetUrl = data.url || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clientsArr) => {
      for (const client of clientsArr) {
        if ("focus" in client) {
          await client.focus();
          client.postMessage({
            type: "AVEN_PUSH_NAVIGATE",
            linkView: data.linkView || "",
            linkRef: data.linkRef || "",
            recordRef: data.recordRef || "",
          });
          return client;
        }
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
