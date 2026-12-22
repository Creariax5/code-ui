import type { Attachment } from './api';

/** Message écrit sans réseau : gardé sur le téléphone, le service worker l'envoie dès que la connexion revient. */
export interface OutboxItem {
  id: string;
  key: string;                 // conversation (id de session, ou clé temporaire d'une nouvelle conversation)
  cwd: string;
  sessionId?: string;
  text: string;
  files: Attachment[];
  model?: string;
  effort?: string;
  templates?: string[];
  createdAt: number;
}

const open = () => new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open('code-ui-outbox', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' });
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction('items', mode);
    const req = fn(t.objectStore('items'));
    t.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}

export const outboxList = async (): Promise<OutboxItem[]> => ((await run('readonly', (s) => s.getAll())) ?? []).sort((a, b) => a.createdAt - b.createdAt);
export const outboxAdd = (item: OutboxItem) => run('readwrite', (s) => { s.put(item); });
export const outboxRemove = (id: string) => run('readwrite', (s) => { s.delete(id); });

/** Demande au service worker d'envoyer ce qui attend (il le fait aussi seul via Background Sync quand le navigateur le permet). */
export async function flushOutbox() {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.ready;
  try { await (reg as any).sync?.register('outbox'); } catch { /* pas de Background Sync (iOS) */ }
  reg.active?.postMessage({ type: 'flush' });
}

export async function clearOfflineData() {
  const reg = await navigator.serviceWorker?.getRegistration();
  reg?.active?.postMessage({ type: 'clear' });
}
