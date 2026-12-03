// Service worker of the installed app (PWA). The UI needs its server, so this keeps no app
// offline: it always asks the network first, so a new build shows at once, and falls back to the
// last copy of the page and its files only when the server can't be reached, where the page then
// shows that it is reconnecting. The API and the WebSocket are never touched.
const CACHE = 'claus-shell';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.add('/')).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || /^\/(api|ws)(\/|$)/.test(url.pathname)) return;
  const key = req.mode === 'navigate' ? '/' : req;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(key, copy));
        }
        return res;
      })
      .catch(() => caches.match(key).then((hit) => hit ?? Response.error())),
  );
});
