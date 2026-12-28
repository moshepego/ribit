/* פתיחת התוכנה בלי אינטרנט. כאן נשמר רק דף התוכנה עצמו, ולא נתונים של משתמשים.
   כשיש רשת תמיד נטענת הגרסה החדשה. העותק השמור משמש כשאין רשת, או כשהיא לא עונה תוך 5 שניות */
const BOX = 'ribit-app-1', PAGE = './', MORE = ['app.webmanifest', 'icon-192.png', 'icon-512.png'];
const page = new URL(PAGE, self.registration.scope).pathname;
addEventListener('install', e => e.waitUntil((async () => { const c = await caches.open(BOX); await c.addAll([PAGE, ...MORE].map(u => new Request(u, { cache: 'no-cache' }))); await skipWaiting(); })()));
addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('ribit-app-') && k !== BOX) await caches.delete(k); await clients.claim(); })()));
addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (e.request.mode === 'navigate') {
    if (u.pathname !== page && u.pathname !== page + 'index.html') return;
    const net = fetch(e.request, { cache: 'no-cache' }).then(async r => { if (r.ok && !r.redirected) await (await caches.open(BOX)).put(PAGE, r.clone()).catch(() => {}); return r; });
    e.waitUntil(net.catch(() => {}));
    e.respondWith((async () => {
      const kept = () => caches.match(PAGE, { cacheName: BOX });
      const first = await Promise.race([net.catch(() => null), new Promise(ok => setTimeout(ok, 5000))]);
      return first && first.status < 500 ? first : await kept() || first || net;
    })());
  } else if (MORE.some(f => u.pathname === page + f)) e.respondWith(caches.match(e.request, { cacheName: BOX, ignoreSearch: true }).then(r => r || fetch(e.request)));
});
