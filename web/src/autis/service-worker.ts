// Le service worker ne met en cache que l’interface ; les notes restent dans IndexedDB et sur le serveur.
type EvenementSW = {
  request: Request;
  waitUntil(travail: Promise<unknown>): void;
  respondWith(reponse: Promise<Response>): void;
};
const worker = self as unknown as {
  location: Location;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  addEventListener(type: string, action: (event: EvenementSW) => void): void;
};
const CACHE = 'autis-shell-v1';
worker.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll([
          '/autis/',
          '/autis/logo.svg',
          '/autis/logo-inverse.svg',
          '/autis/symbole.svg',
          '/autis/icone-ios-v2-180.png',
          '/autis/apple-touch-icon.png?v=20261213-3',
          '/autis/icone-ios-v2-192.png',
          '/autis/icone-ios-v2-512.png',
        ]),
      ),
  );
  void worker.skipWaiting();
});
worker.addEventListener('activate', (event) => {
  event.waitUntil(worker.clients.claim());
});
worker.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== 'GET' ||
    url.origin !== worker.location.origin ||
    url.pathname.startsWith('/api/')
  )
    return;
  if (!url.pathname.startsWith('/autis/') && !url.pathname.startsWith('/assets/')) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copie = response.clone();
          event.waitUntil(
            caches.open(CACHE).then(async (cache) => {
              await cache.put(event.request, copie);
              const cles = await cache.keys();
              if (cles.length > 50) await cache.delete(cles[0]!);
            }),
          );
        }
        return response;
      })
      .catch(async () => (await caches.match(event.request)) || Response.error()),
  );
});
