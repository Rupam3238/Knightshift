self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((tabs) =>
      tabs.length ? tabs[0].focus() : self.clients.openWindow("/"),
    ),
  );
});

self.addEventListener("push", (event) => {
  const { body } = event.data.json();
  event.waitUntil(
    self.registration.showNotification("The Bat-Signal is up", { body, icon: "/icon.png", tag: "timer", renotify: true }),
  );
});
