// 리본 오프라인 실행: 한 번 연 뒤에는 인터넷이 없어도 앱(옷장·일정·영어·보드게임 패널)이 열리게 한다.
// 항상 인터넷 먼저(새 배포가 바로 보이게) → 4초 안에 답이 없거나 실패하면 저장해 둔 것을 쓴다.
// build.py가 BUILD(배포 번호)와 PRECACHE(index.html + ba/ 파일 목록)를 채운다. 배포마다 새 저장소를 만들고 옛것은 지운다.
// 다른 주소(영어 손글씨 모델 등)와 방 번호 중계(ntfy)는 건드리지 않는다 → 그런 기능은 원래대로 인터넷이 필요하다.
const BUILD = /* BUILD */'dev';
const PRECACHE = /* PRECACHE */['./', './index.html'];
const CACHE = 'ribbon-' + BUILD;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('ribbon-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(new URL('./', self.location).pathname) || url.pathname.endsWith('.apk')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = req.mode === 'navigate' ? './index.html' : req;
    try {
      const res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(Error('slow')), 4000))]);
      if (res.ok && res.type === 'basic') cache.put(key, res.clone()).catch(() => {});
      return res;
    } catch (err) {
      const hit = await cache.match(key, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
