// Service worker : app installable, utilisable hors connexion, notifications push, envoi différé des messages.
// La page et les données passent d'abord par le réseau (jamais de version périmée si on est en ligne) ;
// le cache ne sert que quand le réseau est coupé ou trop lent.
const VERSION = 'v4';
const SHELL = `shell-${VERSION}`;
const ASSETS = `assets-${VERSION}`;
const API = `api-${VERSION}`;
const KEEP = [SHELL, ASSETS, API];
const API_CACHEABLE = /^\/api\/(auth\/me|projects|sessions(\/[\w-]+)?|templates|commands)$/;
const NETWORK_TIMEOUT = 6000;

// À l'installation on met déjà la page et ses fichiers en cache : l'app s'ouvre hors connexion dès le 1er lancement suivant.
async function precache() {
  const res = await fetch('/', { credentials: 'same-origin', cache: 'no-cache' });
  if (!res.ok) return;
  const html = await res.clone().text();
  await (await caches.open(SHELL)).put('/index.html', res);
  const assets = await caches.open(ASSETS);
  await Promise.all([...html.matchAll(/\/assets\/[^"']+/g)].map((m) => assets.add(m[0]).catch(() => {})));
}
self.addEventListener('install', (e) => { e.waitUntil(precache().catch(() => {}).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

/** Réseau d'abord ; le cache ne répond que si le réseau échoue ou dépasse le délai (et seulement s'il y a quelque chose en cache). */
async function networkFirst(req, cacheName, key, nav) {
  const cache = await caches.open(cacheName);
  const k = key || req;
  // Une requête de navigation ne peut pas être rejouée telle quelle (Safari la refuse) : on en refait une équivalente.
  const net = fetch(nav ? new Request(req.url, { credentials: 'same-origin' }) : req).then((res) => { if (res.ok) cache.put(k, res.clone()); return res; });
  const cached = await cache.match(k);
  if (!cached) return net;
  return Promise.race([net.catch(() => cached), new Promise((resolve) => setTimeout(() => resolve(cached), NETWORK_TIMEOUT))]);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Les pages /api (connexion Google, ouverture ou téléchargement d'un fichier) passent directement par le réseau : elles redirigent, notamment vers google.com, ce que le service worker ne sait pas relayer.
  if (url.pathname.startsWith('/api/')) { if (req.mode === 'navigate') return; }
  if (req.mode === 'navigate') return e.respondWith(networkFirst(req, SHELL, '/index.html', true).catch(() => new Response('Hors connexion. Ouvre l’app une fois avec du réseau pour pouvoir la retrouver ensuite sans connexion.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } })));
  if (url.pathname.startsWith('/assets/')) {
    return e.respondWith(caches.open(ASSETS).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) { c.put(req, res.clone()); c.keys().then((k) => { if (k.length > 60) k.slice(0, k.length - 30).forEach((x) => c.delete(x)); }); }
      return res;
    }));
  }
  if (API_CACHEABLE.test(url.pathname)) return e.respondWith(networkFirst(req, API));
  if (/\.(png|webmanifest)$/.test(url.pathname)) return e.respondWith(networkFirst(req, SHELL));
});

// ---------- Messages écrits hors connexion ----------
const openDb = () => new Promise((resolve, reject) => {
  const r = indexedDB.open('code-ui-outbox', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' });
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
const tx = async (mode, fn) => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('items', mode);
    const out = fn(t.objectStore('items'));
    t.oncomplete = () => { db.close(); resolve(out && 'result' in out ? out.result : undefined); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
};
const listItems = async () => ((await tx('readonly', (s) => s.getAll())) || []).sort((a, b) => a.createdAt - b.createdAt);
const removeItems = (ids) => tx('readwrite', (s) => { ids.forEach((id) => s.delete(id)); });

const tell = async (msg) => { for (const c of await self.clients.matchAll({ includeUncontrolled: true })) c.postMessage(msg); };
const notify = (title, body, tag, url) => self.registration.showNotification(title, { body, tag, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: url || '/' } }).catch(() => {});
const clip = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** Les messages d'une même conversation partent ensemble, en un seul tour : Claude ne répond qu'à un tour à la fois. */
async function flushOutbox() {
  const items = await listItems();
  const groups = new Map();
  for (const it of items) groups.set(it.key, [...(groups.get(it.key) || []), it]);
  let retry = false;
  for (const [key, list] of groups) {
    const last = list[list.length - 1];
    const body = {
      clientId: list[0].id,
      cwd: last.cwd,
      sessionId: list.find((i) => i.sessionId)?.sessionId,
      text: list.map((i) => i.text).filter(Boolean).join('\n\n'),
      files: list.flatMap((i) => i.files || []).slice(0, 10),
      model: last.model,
      effort: last.effort,
      templates: list[0].templates,
    };
    let res;
    try { res = await fetch('/api/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
    catch { retry = true; break; }   // toujours hors connexion
    const label = clip(body.text || 'pièce jointe', 80);
    if (res.status === 201) {
      const { sessionId } = await res.json();
      await removeItems(list.map((i) => i.id));
      await tell({ type: 'outbox', sent: { key, sessionId } });
      await notify('Message envoyé à Claude', `${label}\nTu seras prévenu quand il aura fini.`, `sent-${sessionId}`, `/#/c/${sessionId}`);
    } else if (res.status === 409) {
      retry = true;   // Claude répond déjà dans cette conversation : on réessaie plus tard
    } else if (res.status === 401) {
      await notify('Message en attente', 'Reconnecte-toi à l’app pour envoyer tes messages.', 'outbox-auth', '/');
      retry = true; break;
    } else {
      const err = await res.json().catch(() => ({}));
      await removeItems(list.map((i) => i.id));
      await tell({ type: 'outbox' });
      await notify('Message non envoyé', `${clip(err.error || `Erreur ${res.status}`, 100)}\n« ${label} »`, `fail-${key}`, '/');
    }
  }
  await tell({ type: 'outbox' });
  if (retry) throw new Error('retry');
}

const lockedFlush = () => (navigator.locks ? navigator.locks.request('outbox-flush', flushOutbox) : flushOutbox());

self.addEventListener('sync', (e) => { if (e.tag === 'outbox') e.waitUntil(lockedFlush()); });
self.addEventListener('message', (e) => {
  const m = e.data || {};
  if (m.type === 'flush') e.waitUntil(lockedFlush().catch(() => {}));
  if (m.type === 'clear') e.waitUntil(Promise.all([caches.keys().then((k) => Promise.all(k.map((x) => caches.delete(x)))), tx('readwrite', (s) => { s.clear(); })]));
});

// ---------- Notifications push ----------
self.addEventListener('push', (e) => {
  const d = e.data ? e.data.json() : {};
  e.waitUntil(
    self.registration.showNotification(d.title || 'Claude Code', {
      body: d.body || 'Claude a terminé.',
      tag: d.tag,
      renotify: true,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: d.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const w = wins.find((c) => 'focus' in c);
      if (w) { w.navigate(url).catch(() => {}); return w.focus(); }
      return self.clients.openWindow(url);
    }),
  );
});
