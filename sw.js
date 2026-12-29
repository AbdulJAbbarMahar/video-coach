// Runs between the page and the network. It keeps the app usable without internet, and adds two headers that let
// the browser use several processor cores for the AI (GitHub Pages cannot send them itself).
const STORE = 'video-coach-app-1', LIBRARY = 'https://cdn.jsdelivr.net/';
const FILES = ['./', 'app.mjs', 'motion.mjs', 'sound.mjs', 'captions.mjs', 'picture.mjs', 'voice.mjs', 'see.mjs', 'join.mjs', 'coach.js', 'autopilot.js', 'expert.js', 'scenes.json', 'expert.bin', 'manifest.webmanifest', 'icon.svg'];

self.oninstall = (e) => { self.skipWaiting(); e.waitUntil(caches.open(STORE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))); };
self.onactivate = (e) => e.waitUntil(Promise.all([
  self.clients.claim(),
  caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith('video-coach-app-') && k !== STORE).map((k) => caches.delete(k)))),
]));

self.onfetch = (e) => {
  const { request } = e, own = new URL(request.url).origin === location.origin;
  if (request.method === 'GET' && (own || request.url.startsWith(LIBRARY))) e.respondWith(answer(request, own));
};

// Own files: newest from the network, saved copy when offline. Library files have fixed versions, so the saved copy comes first.
async function answer(request, own) {
  const store = await caches.open(STORE), saved = () => store.match(request, { ignoreSearch: own });
  let reply = own ? null : await saved();
  if (!reply) {
    try {
      reply = await fetch(request, own ? { cache: 'no-cache' } : {}); // always ask for the newest, or old and new files get mixed after an update
      if (reply.ok) store.put(own ? request.url.split('?')[0] : request, reply.clone()).catch(() => {}); // a full disk only means no offline copy
    } catch (error) {
      reply = await saved();
      if (!reply) throw error;
    }
  }
  if (!own || reply.type === 'opaque') return reply;
  const headers = new Headers(reply.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  return new Response(reply.body, { status: reply.status, statusText: reply.statusText, headers });
}
