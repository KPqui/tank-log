// App shell cache: network first; the cached copy when the network fails, answers with an error or takes over 4 s.
// Raise CACHE and every ?v= together on a release, so an old page never mixes with new scripts.
// Data calls to api.github.com are never cached.
const CACHE = "flowerphile-v82";
const SHELL = ["./", "./index.html", "./start.html", "./manifest.webmanifest", "./specimen.js?v=82", "./bgart.js?v=82","./stylize.js?v=82","./rules.js?v=82","./feed.js?v=82","./chart.js?v=82","./bridge.js?v=82","./howto.js?v=82","./quiz.js?v=82","./branches.js?v=82","./ai.js?v=82","./steps.js?v=82","./outbox.js?v=82","./guest.js?v=82","./guestpage.js?v=82","./guest.html", "./store.js?v=82", "./app.js?v=82", "./fonts/old-standard-regular.woff2", "./fonts/old-standard-bold.woff2", "./fonts/old-standard-italic.woff2", "./icons/icon-192.png", "./icons/icon-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("flowerphile-") && k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  const live = fetch(e.request).then(r => {
    if (!r.ok) throw r;                                    // an error page never replaces a good copy
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  });
  e.respondWith(caches.match(e.request).then(hit => {
    const slow = hit && new Promise(res => setTimeout(() => res(hit), 4000));
    return (hit ? Promise.race([live, slow]) : live).catch(async err => hit
      || (e.request.mode === "navigate" && await caches.match("./index.html")) || (err instanceof Response ? err : Response.error()));
  }));
});
