/* 山河武俠演示 service worker：殼層網路優先，Pyodide／字型快取優先。 */
const VERSION = "20261207-jianghu-story-b2-public";
const CACHE_IMMUTABLE = "shanhe-immutable-" + VERSION;
const CACHE_RUNTIME = "shanhe-runtime-" + VERSION;

const SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./version.json",
  "./favicon.svg",
  "./css/app.css",
  "./js/app.js",
  "./js/worker.js",
  "./js/rig.js",
  "./js/motion.js",
  "./js/save.js",
  "./js/map.js",
  "./js/tutorial.js",
  "./js/event.js",
  "./js/world.js",
  "./js/questlog.js",
  "./js/story.js",
  "./js/worldmap.js",
  "./js/pwa.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
];

const MAP_PARTS = [
  "./assets/world/parts/catalog.json",
  "./assets/world/qinghedu.scene.json",
  "./assets/world/world.scene.json",
  "./assets/world/parts/lm_deer_stele.png",
  "./assets/world/parts/wall_yard.png",
  "./assets/world/parts/field_ridge.png",
  "./assets/world/parts/field_plot.png",
  "./assets/world/parts/lm_qinghedu_hut.png",
  "./assets/world/parts/bank_curve.png",
  "./assets/world/parts/lm_kuaidao_gate.png",
  "./assets/world/parts/lm_wahuang_gate.png",
  "./assets/world/parts/bamboo_clump.png",
  "./assets/world/parts/boat_skiff.png",
  "./assets/world/parts/bridge_stone.png",
  "./assets/world/parts/bridge_wood.png",
  "./assets/world/parts/bush.png",
  "./assets/world/parts/hill_near.png",
  "./assets/world/parts/house_thatch.png",
  "./assets/world/parts/house_tile.png",
  "./assets/world/parts/house_tile_side.png",
  "./assets/world/parts/lm_fork_stone.png",
  "./assets/world/parts/lm_jizhen_board.png",
  "./assets/world/parts/lm_luming_eave.png",
  "./assets/world/parts/lm_qinghedu_ferry.png",
  "./assets/world/parts/lm_wang_gate.png",
  "./assets/world/parts/mist_band.png",
  "./assets/world/parts/mountain_far.png",
  "./assets/world/parts/overlay_leaves.png",
  "./assets/world/parts/overlay_mist.png",
  "./assets/world/parts/overlay_snow.png",
  "./assets/world/parts/path_curve.png",
  "./assets/world/parts/path_dirt.png",
  "./assets/world/parts/path_fork.png",
  "./assets/world/parts/path_straight.png",
  "./assets/world/parts/pier_steps.png",
  "./assets/world/parts/reed_clump.png",
  "./assets/world/parts/rock_low.png",
  "./assets/world/parts/rock_pile.png",
  "./assets/world/parts/shed_open.png",
  "./assets/world/parts/stall_shed.png",
  "./assets/world/parts/stele_plain.png",
  "./assets/world/parts/tree_leafy.png",
  "./assets/world/parts/tree_pine.png",
  "./assets/world/parts/tree_willow.png",
  "./assets/world/parts/water_bar.png",
];


const IMMUTABLE_PREFIXES = [
  "/vendor/pyodide/",
  "/vendor/fonts/",
];

function sameOrigin(url) {
  return url.origin === self.location.origin;
}

function isImmutable(url) {
  const path = url.pathname;
  return IMMUTABLE_PREFIXES.some((p) => path.includes(p));
}

function isNetworkFirst(url) {
  const path = url.pathname;
  if (isImmutable(url)) return false;
  return (
    path.endsWith("/") ||
    /\.(html?|js|css|json|webmanifest|zip)$/i.test(path)
  );
}

async function fromNetwork(request, cacheName, timeoutMs) {
  const ctrl = new AbortController();
  const timer = timeoutMs ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const response = await fetch(request, { signal: timeoutMs ? ctrl.signal : undefined, cache: "no-store" });
    if (timer) clearTimeout(timer);
    if (response && response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    if (timer) clearTimeout(timer);
    throw err;
  }
}

async function networkFirst(request) {
  try {
    const response = await fromNetwork(request, CACHE_RUNTIME, 8000);
    if (response && (response.ok || response.type === "opaque")) return response;
  } catch (_) {
    /* fall through to cache */
  }
  const cached = await caches.match(request, { ignoreSearch: true });
  if (cached) return cached;
  if (request.mode === "navigate") {
    const shell = await caches.match("./index.html") || await caches.match("./");
    if (shell) return shell;
  }
  return fetch(request);
}

async function cacheFirst(request) {
  const cached = await caches.match(request, { ignoreSearch: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    const cache = await caches.open(CACHE_IMMUTABLE);
    cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_RUNTIME);
    await Promise.all(
      SHELL.concat(MAP_PARTS).map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => null)),
    );
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keep = new Set([CACHE_IMMUTABLE, CACHE_RUNTIME]);
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith("shanhe-") && !keep.has(key))
        .map((key) => caches.delete(key)),
    );
    await self.clients.claim();
    const clients = await self.clients.matchAll({ type: "window" });
    for (const client of clients) {
      client.postMessage({ type: "SW_ACTIVATED", version: VERSION });
    }
  })());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return;
  }
  if (!sameOrigin(url)) return;
  // Let the browser handle the SW script itself.
  if (url.pathname.endsWith("/sw.js")) return;

  if (isImmutable(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (isNetworkFirst(url) || request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }
  // 圖片等靜態檔：先網路，失敗再用快取
  event.respondWith(networkFirst(request));
});
