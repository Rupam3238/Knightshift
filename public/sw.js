self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((tabs) =>
      tabs.length ? tabs[0].focus() : self.clients.openWindow("/"),
    ),
  );
});

// Recorded here so the Logs tab can show whether a push ever reached this device.
async function record(text) {
  const cache = await caches.open("ks-log");
  const old = await (await cache.match("/sw-log"))?.json() ?? [];
  await cache.put("/sw-log", new Response(JSON.stringify([...old, `${new Date().toLocaleTimeString("en-IN")} ${text}`].slice(-40))));
}

self.addEventListener("push", (event) => {
  const { body } = event.data.json();
  event.waitUntil(
    self.registration.showNotification("Batman", { body, icon: "/icon.png", tag: "timer", renotify: true }).then(
      () => record(`shown: ${body}`),
      (error) => record(`received but NOT shown: ${error.message}`),
    ),
  );
});
