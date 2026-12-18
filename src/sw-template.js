/* Service worker (round nov26e, #79): repeat visits load from Cache Storage; a new deploy drops stale data.
 * Written to dist/sw.js by the vite plugin with __BUILD__ replaced (so every deploy ships a byte-different
 * worker, which the browser installs and activates at once).
 *  - hashed bundles (/assets/*-<hash>.*): cache-first, kept across builds (content-addressed, never stale);
 *  - big unhashed files (/data, /basis, /assets/{tex,hdri,figurines}, /fallback/frames): cache-first in a cache named after the
 *    CURRENT build, which the worker reads from /version.json at every page load (one small no-store request,
 *    in parallel with the HTML) — when it changes, the old data caches are deleted before anything is served;
 *  - never touched: pages / navigations (always fresh from the network), /__login, /__logout,
 *    /version.json, /sw.js, Range requests (the fallback video), anything that isn't a plain 200 (no 401s).
 */
const BUILD = "__BUILD__";
const STATIC = "static-v1";
// paths are matched relative to the worker's scope, so the site also works under a sub-path (e.g. GitHub Pages)
const SCOPE = new URL(self.registration.scope).pathname; // "/" or "/portfolio-flythrough/"
const HASHED = /^assets\/.+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/;
const DATA = /^(?:data|basis|assets\/(?:tex|hdri|figurines)|fallback\/frames)\//; // + round 10: the phone scrub's segments

let buildP = null;
async function currentBuild() {
  try {
    const r = await fetch(`${SCOPE}version.json`, { cache: "no-store", credentials: "same-origin" });
    if (!r.ok) return null; // logged out (401) / offline: don't use the data cache
    const b = (await r.json()).build;
    for (const k of await caches.keys()) if (k.startsWith("data-") && k !== "data-" + b) await caches.delete(k);
    return b;
  } catch {
    return null;
  }
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      buildP = currentBuild();
      await buildP;
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("message", (e) => {
  if (e.data === "build") e.source?.postMessage({ build: BUILD });
});

async function cached(cacheName, req) {
  const c = await caches.open(cacheName);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.status === 200 && res.type === "basic") c.put(req, res.clone()).catch(() => {});
  return res;
}

self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.mode === "navigate") {
    buildP = currentBuild(); // a page load: re-read the deployed build (the HTML itself goes to the network)
    return;
  }
  if (r.method !== "GET" || r.headers.has("range")) return;
  const u = new URL(r.url);
  if (u.origin !== self.location.origin) return;
  if (!u.pathname.startsWith(SCOPE)) return;
  const p = u.pathname.slice(SCOPE.length);
  if (HASHED.test(p)) {
    e.respondWith(cached(STATIC, r));
    return;
  }
  if (DATA.test(p)) {
    e.respondWith(
      (async () => {
        const b = await (buildP ??= currentBuild());
        return b ? cached("data-" + b, r) : fetch(r);
      })(),
    );
  }
});
