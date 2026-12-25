// App shell cache: network first; the cached copy when the network fails, answers with an error or takes over 4 s.
// Raise CACHE and every ?v= together on a release, so an old page never mixes with new scripts.
// Data calls to api.github.com are never cached.
const CACHE = "flowerphile-v91";
const SHELL = ["./", "./index.html", "./start.html", "./manifest.webmanifest", "./specimen.js?v=91", "./bgart.js?v=91","./stylize.js?v=91","./rules.js?v=91","./feed.js?v=91","./chart.js?v=91","./bridge.js?v=91","./howto.js?v=91","./quiz.js?v=91","./branches.js?v=91","./ai.js?v=91","./steps.js?v=91","./outbox.js?v=91","./guest.js?v=91","./guestgame.js?v=91","./guestpage.js?v=91","./guest.html", "./app.js?v=91", "./icons/icon-192.png", "./icons/icon-512.png", "./fonts/old-standard-tt-latin-400-normal.woff2", "./fonts/old-standard-tt-latin-400-italic.woff2", "./fonts/old-standard-tt-latin-700-normal.woff2"];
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
