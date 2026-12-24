/* 두뇌 신경 자극 랩 — Service Worker (오프라인 캐시)
 *
 * 원칙
 *  - 앱 셸과 모든 정적 자산(index.html, manifest, 아이콘, 바이노럴·자극음 mp3)을 install 때 미리 캐시한다.
 *  - 페이지 이동(navigate)은 네트워크 우선, 실패하면 캐시된 index.html.
 *  - 그 밖의 정적 파일은 캐시 우선 + 뒤에서 갱신(stale-while-revalidate).
 *  - Range 요청(오디오)은 캐시된 파일에서 206으로 잘라 응답해 오프라인에서도 재생된다.
 *  - 외부 오리진 요청은 가로채지 않는다.
 *  - 배포 후 파일을 바꾸면 VERSION만 올리면 이전 캐시가 지워진다.
 */
const VERSION = 'brain-lab-v2';
const CACHE = VERSION;

const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './gamma40hz.mp3',
  './tone_c4.mp3',
  './tone_d4.mp3',
  './tone_e4.mp3',
  './tone_f4.mp3',
  './tone_g4.mp3',
  './tone_a4.mp3',
  './tone_b4.mp3',
  './tone_c5.mp3'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 하나가 실패해도 설치는 계속되도록 개별 add + catch
    await Promise.all(
      PRECACHE.map((url) =>
        cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
      )
    );
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((k) => k !== CACHE && k.indexOf('brain-lab-') === 0).map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting' || (event.data && event.data.type === 'SKIP_WAITING')) {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 오디오 탐색용 Range 요청: 캐시에 있으면 잘라서 206으로, 없으면 네트워크로
  if (req.headers.has('range')) {
    event.respondWith((async () => {
      const cached = await caches.match(req, { ignoreSearch: true });
      if (!cached) return fetch(req);
      try {
        const buf = await cached.arrayBuffer();
        const total = buf.byteLength;
        const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
        let start = m && m[1] !== '' ? parseInt(m[1], 10) : 0;
        let end = m && m[2] !== '' ? parseInt(m[2], 10) : total - 1;
        if (isNaN(start) || start < 0) start = 0;
        if (isNaN(end) || end >= total) end = total - 1;
        if (start > end) {
          return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + total } });
        }
        const part = buf.slice(start, end + 1);
        return new Response(part, {
          status: 206,
          statusText: 'Partial Content',
          headers: {
            'Content-Type': cached.headers.get('content-type') || 'audio/mpeg',
            'Content-Range': 'bytes ' + start + '-' + end + '/' + total,
            'Content-Length': String(part.byteLength),
            'Accept-Ranges': 'bytes'
          }
        });
      } catch (e) {
        return cached;
      }
    })());
    return;
  }

  // 페이지 이동: 네트워크 우선 → 실패 시 캐시
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('./index.html', copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() =>
          caches.match('./index.html').then((r) => r || caches.match('./'))
        )
    );
    return;
  }

  // 정적 자산: 캐시 우선 + 뒤에서 갱신
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      const net = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => hit);
      return hit || net;
    })
  );
});
