// Frogel の Service Worker：一度開いたら、ネットにつながっていなくても開けるようにする（PWA）。
//
// ビルドのとき（vite.config.ts の serviceWorker プラグイン）に、下の PRECACHE と CACHE の印を
// そのビルドのファイルの一覧と版に置き換えて dist/sw.js にする。ビルドが変われば sw.js の中身も変わるので、
// ブラウザが新しい版に入れ替え、古い取り置きは消える。
//
// - 入れたときに、画面・計算エンジン・アイコンなどアプリのファイルをすべて取り置く
// - 画面（index.html）はネットを先に使い、つながらないときだけ取り置きを使う（更新がすぐ届くように）
// - assets/ のファイルは名前に中身の印（ハッシュ）が付いていて中身が変わらないので、取り置きを先に使う
// - ブックのデータは IndexedDB にあり、ここでは扱わない

const PRECACHE = __PRECACHE__;
const CACHE = `frogel-${__VERSION__}`;
const scope = self.registration.scope;
const assetsPath = new URL("assets/", scope).pathname;
const appPath = new URL(scope).pathname;
/** 紹介ページ（about/）とハンドブック（docs/）、その写真（images/）と動画（videos/）、サンプル（samples/）。アプリではないので扱わない */
const sitePaths = ["about/", "docs/", "images/", "videos/", "samples/"].map((path) => new URL(path, scope).pathname);
/**
 * 取り置きを探すときは Vary を見ない。画面は crossorigin 付きで読み込む（Origin の見出しが付く）ので、
 * サーバーが「Vary: Origin」を返すと、同じファイルなのに取り置きが見つからなくなるため
 */
const MATCH = { ignoreVary: true };

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll([scope, ...PRECACHE.map((file) => new URL(file, scope).href)].map((url) => new Request(url, { cache: "reload" }))),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      // 消すのは前の版の Frogel の取り置きだけ。同じ場所（tomy5.github.io）のほかのページの取り置きには触れない
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("frogel-") && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    // アプリの画面のときだけ。紹介ページなどを開いたときに、その中身をアプリの画面として取り置かないように
    if (url.pathname !== appPath && url.pathname !== `${appPath}index.html`) return;
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) keep(scope, response.clone());
          return response;
        })
        .catch(() => caches.match(scope, MATCH).then((hit) => hit ?? Response.error())),
    );
    return;
  }
  if (!isCacheable(url)) return;
  if (url.pathname.startsWith(assetsPath)) {
    event.respondWith(
      caches.match(request, MATCH).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            if (response.ok) keep(request, response.clone());
            return response;
          }),
      ),
    );
    return;
  }
  // アイコンなど：ネットを先に使い、つながらないときは取り置き
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) keep(request, response.clone());
        return response;
      })
      .catch(() => caches.match(request, MATCH).then((hit) => hit ?? Response.error())),
  );
});

/** このアプリのファイルだけを取り置く（Service Worker 自身は除く） */
function isCacheable(url) {
  return (
    url.origin === self.location.origin &&
    url.href.startsWith(scope) &&
    !url.pathname.endsWith("/sw.js") &&
    !sitePaths.some((path) => url.pathname.startsWith(path))
  );
}

function keep(key, response) {
  caches.open(CACHE).then((cache) => cache.put(key, response));
}
