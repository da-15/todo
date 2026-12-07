// キャッシュバージョン。アセットを更新したらここをインクリメントする。
const CACHE_NAME = "todo-pwa-v2-1";

const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./favicon.svg",
  "./apple-touch-icon.png",
  "./icon-192.png",
  "./icon-512.png",
  "./js/main.js",
  "./js/config.js",
  "./js/dateUtils.js",
  "./js/badge.js",
  "./js/storage/settings.js",
  "./js/storage/syncMeta.js",
  "./js/storage/taskStore.js",
  "./js/google/auth.js",
  "./js/google/tasksApi.js",
  "./js/sync/googleTasksSync.js",
  "./js/ui/taskItem.js",
  "./js/ui/taskEditor.js",
  "./js/ui/settingsView.js",
  "./js/ui/installGuide.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // ナビゲーションは index.html にフォールバックしつつオフライン対応
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(() => caches.match("./index.html")),
    );
    return;
  }

  // アプリ本体アセット: キャッシュ優先（バックグラウンド更新なし、SW更新で入れ替え）
  event.respondWith(
    caches.match(event.request).then(
      (cached) =>
        cached ||
        fetch(event.request).then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return res;
        }),
    ),
  );
});
