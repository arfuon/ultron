const CACHE_NAME = "ultron-core-v1";

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(["/icons/icon.svg", "/icons/icon-192.png", "/icons/icon-512.png"]).catch(() => {});
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("push", (event) => {
  let payload = {
    title: "ULTRON // INCOMING NEURAL CALL",
    body: "Boss, aapka scheduled briefing ready hai — tap to answer.",
    url: "/",
    tag: `ultron-push-${Date.now()}`,
    reminder: null,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        ...payload,
        ...parsed,
      };
    } catch {
      try {
        payload.body = event.data.text() || payload.body;
      } catch {
        // Ignore malformed push payload
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      vibrate: [300, 120, 300, 120, 600],
      requireInteraction: true,
      renotify: true,
      tag: payload.tag,
      actions: [{ action: "answer", title: "Answer 2-Way Call" }],
      data: {
        url: payload.url || "/",
        reminder: payload.reminder || null,
      },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};
  const reminder = notifData.reminder || null;
  let targetUrl = notifData.url || "/";
  if (reminder && !targetUrl.includes("callReminder=")) {
    const sep = targetUrl.includes("?") ? "&" : "?";
    targetUrl = `${targetUrl}${sep}callReminder=${encodeURIComponent(
      JSON.stringify(reminder)
    )}`;
  }

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientsArr) => {
      for (const client of clientsArr) {
        if ("focus" in client) {
          if (reminder && "postMessage" in client) {
            client.postMessage({ type: "ultron-open-call", reminder });
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.pathname.startsWith("/api/") ||
    url.origin !== self.location.origin
  ) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok && url.pathname.startsWith("/icons/")) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
