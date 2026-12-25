// Shows a notice to the User, and opens what it is about. It answers no request and keeps nothing, so it can never
// serve an old version of the product. The page registers it once she turns notices on (lib/client/push.ts).

// The page she turns notices on in is taken over at once, so that a tap can show the request in it.
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  const { title, body, tag, navigate } = event.data.json().notification;
  // A newer notice about the same request takes the place of the older one, and is heard all the same.
  event.waitUntil(self.registration.showNotification(title, { body, tag, renotify: true, icon: "/icon-192.png", data: { navigate } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open(new URL(event.notification.data.navigate)));
});

async function open({ pathname, search }) {
  const address = self.location.origin + pathname + search;
  const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const page = pages.find((p) => p.url === address) ?? pages[0];
  if (!page) return self.clients.openWindow(address);
  try {
    const shown = await page.focus();
    if (shown.url !== address) await shown.navigate(address);
    // Already there, it reads again what it shows (useLoad in components/ui.tsx).
    else shown.postMessage("notice");
  } catch {
    // A page this file has not taken over cannot be sent anywhere from here.
    await self.clients.openWindow(address);
  }
}
