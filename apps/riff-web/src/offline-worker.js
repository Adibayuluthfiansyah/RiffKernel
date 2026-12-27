/* The build supplies the asset list and integrity digests. */
const scope = self.registration.scope;
const prefix = `riffkernel:${scope}:`;
const version = prefix + build;
const urls = new Map(assets.map(([path, integrity]) => [new URL(path, scope).href, integrity]));

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(version);
    await cache.addAll(Array.from(urls, ([url, integrity]) => new Request(url, { cache: "reload", integrity })));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(prefix) && name !== version).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const [address] = event.request.url.split("#", 1);
  const url = address === scope || address === scope + "?classic" ? new URL("index.html", scope).href : address;
  if (!urls.has(url)) return;
  event.respondWith(caches.open(version).then(async (cache) => await cache.match(url) ?? fetch(event.request)));
});
