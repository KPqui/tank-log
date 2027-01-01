// App shell cache: network first; the cached copy when the network fails, answers with an error or takes over 4 s.
// Raise CACHE and every ?v= together on a release, so an old page never mixes with new scripts.
// Data calls to api.github.com are never cached.
const CACHE = "flowerphile-v97";
const SHELL = ["./", "./index.html", "./start.html", "./manifest.webmanifest", "./specimen.js?v=97", "./bgart.js?v=97","./stylize.js?v=97","./rules.js?v=97","./feed.js?v=97","./chart.js?v=97","./bridge.js?v=97","./howto.js?v=97","./quiz.js?v=97","./branches.js?v=97","./ai.js?v=97","./steps.js?v=97","./outbox.js?v=97","./guest.js?v=97","./premix.js?v=97","./guestgame.js?v=97","./guestpage.js?v=97","./guest.html", "./app.js?v=97", "./icons/icon-192.png", "./icons/icon-512.png", "./fonts/old-standard-tt-latin-400-normal.woff2", "./fonts/old-standard-tt-latin-400-italic.woff2", "./fonts/old-standard-tt-latin-700-normal.woff2"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("flowerphile-") && k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.search === "?check") return;   // ?check: the version check asks the server only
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
