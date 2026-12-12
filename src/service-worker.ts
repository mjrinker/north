/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
// Shows timer alerts pushed by the API while the app is in the background,
// and opens the habit when one is tapped. No fetch handling: the app works
// online/offline exactly as before.

const sw = self as unknown as ServiceWorkerGlobalScope;

interface AlertPayload {
  title?: string;
  body?: string;
  tag?: string | null;
  url?: string | null;
}

sw.addEventListener('install', () => {
  void sw.skipWaiting();
});

sw.addEventListener('activate', event => {
  event.waitUntil(sw.clients.claim());
});

sw.addEventListener('push', event => {
  let data: AlertPayload = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    data = { body: event.data?.text() };
  }
  event.waitUntil(
    (async () => {
      // When the app is on screen it already played the sound: still show the
      // notification (browsers require one per push) but without its sound.
      const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const onScreen = windows.some(c => (c as WindowClient).visibilityState === 'visible');
      const options: NotificationOptions & { renotify?: boolean } = {
        body: data.body || '',
        tag: data.tag || undefined,
        renotify: !!data.tag,
        silent: onScreen,
        icon: '/icon.svg',
        badge: '/icon.svg',
        data: { url: data.url || '/today' },
      };
      await sw.registration.showNotification(data.title || 'North', options);
    })(),
  );
});

sw.addEventListener('notificationclick', event => {
  event.notification.close();
  const path = (event.notification.data as { url?: string } | null)?.url || '/today';
  const target = new URL(path, sw.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = windows.find(c => new URL(c.url).origin === sw.location.origin) as WindowClient | undefined;
      if (existing) {
        try {
          await existing.navigate(target);
        } catch {
          // navigate() fails for uncontrolled clients; focusing is still useful.
        }
        await existing.focus();
        return;
      }
      await sw.clients.openWindow(target);
    })(),
  );
});
