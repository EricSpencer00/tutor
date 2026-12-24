// Network first, so a new build shows at once; the last good copy when offline.
const CACHE = "tutor-1";
const SHELL = ["./", "app.js", "tutor.js", "style.css", "icon.svg", "manifest.webmanifest"];

async function keepWeek(cache) {
  const page = await (await cache.match("./")).text();
  const data = JSON.parse(page.match(/id="data">([\s\S]*?)<\/script>/)[1]);
  const now = new Date();
  const first = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.parse(data.start)) / 864e5);
  const pieces = data.days.slice(Math.max(0, first), first + 7).map((i) => data.pieces[i]).filter((p) => p.text);
  await Promise.all(pieces.map(async (p) => {
    const url = `texts/${p.id}.html`;
    if (!(await cache.match(url))) await cache.add(url).catch(() => {});
  }));
}
self.addEventListener("install", (e) => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  await keepWeek(cache).catch(() => {});
  self.skipWaiting();
})()));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith("tutor-") && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || !url.href.startsWith(self.registration.scope) || url.pathname.includes("/calendar/")) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const network = fetch(e.request).then(async (r) => {
      if (r.ok) {
        const copy = r.clone();
        kept = cache.put(e.request, copy)
          .then(() => e.request.mode === "navigate" && keepWeek(cache)).catch(() => {});
      }
      return r;
    });
    let kept;
    e.waitUntil(network.then(() => kept, () => {}));
    const held = await cache.match(e.request, { ignoreSearch: true });
    if (!held) return network;
    const slow = new Promise((ok) => setTimeout(ok, 2500, held));
    return Promise.race([network.catch(() => held), slow]);
  })());
});
