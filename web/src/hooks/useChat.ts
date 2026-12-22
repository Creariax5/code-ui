import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { api, ApiError, type Attachment, type Msg, type SessionInfo } from '../lib/api';
import { applyEvent, newLive, type Live } from '../lib/live';
import { flushOutbox, outboxAdd, outboxList, outboxRemove, type OutboxItem } from '../lib/outbox';

export interface SendOptions { text: string; files: Attachment[]; model?: string; effort?: string; templates?: string[] }

/**
 * Pilote une conversation : historique lu sur le serveur + tour en cours reçu en SSE.
 * Si la connexion tombe (téléphone verrouillé…), on recharge l'historique et on rejoue le tour depuis le début.
 */
/** Valeur renvoyée par `send` quand le message est gardé pour plus tard (pas de réseau) : l'envoi a réussi, mais pas de conversation encore. */
export const QUEUED = '';

export function useChat(onChange: () => void, onSessionStarted: (id: string) => void) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [cwd, setCwd] = useState<string | null>(null);
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [history, setHistory] = useState<Msg[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [pending, setPending] = useState<OutboxItem[]>([]);
  const [, force] = useReducer((x: number) => x + 1, 0);

  const live = useRef<Live | null>(null);
  const gen = useRef(0);
  const es = useRef<EventSource | null>(null);
  const runId = useRef<string | null>(null);
  const sid = useRef<string | null>(null);
  const raf = useRef(0);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const startedRef = useRef(onSessionStarted);
  startedRef.current = onSessionStarted;
  const draftKey = useRef<string | null>(null);   // clé d'une nouvelle conversation dont le 1er message attend le réseau

  const schedule = () => { if (!raf.current) raf.current = requestAnimationFrame(() => { raf.current = 0; force(); }); };
  const closeStream = () => { es.current?.close(); es.current = null; };

  const attach = useCallback((rid: string, myGen: number) => {
    closeStream();
    runId.current = rid;
    live.current = newLive();
    setRunning(true);
    const src = new EventSource(`/api/runs/${rid}/events?since=0`);
    es.current = src;
    src.onmessage = (m) => {
      if (myGen !== gen.current) return src.close();
      const ev = JSON.parse(m.data);
      applyEvent(live.current!, ev);
      schedule();
      if (ev.type === 'done') { src.close(); void finish(myGen); }
    };
    src.onerror = () => {
      src.close();
      if (myGen !== gen.current) return;
      setTimeout(() => { if (myGen === gen.current) void resync(myGen); }, 1500);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Fin de tour : l'historique du serveur redevient la source de vérité. */
  const finish = useCallback(async (myGen: number) => {
    const id = sid.current;
    if (!id) return;
    try {
      const s = await api.session(id);
      if (myGen !== gen.current) return;
      setHistory(s.messages);
      setInfo(s.info);
    } catch { /* garde l'affichage live si le fichier n'est pas lisible */ }
    if (myGen !== gen.current) return;
    live.current = null;
    runId.current = null;
    setRunning(false);
    force();
    changeRef.current();
  }, []);

  const resync = useCallback(async (myGen: number) => {
    const id = sid.current;
    if (!id) return;
    try {
      const s = await api.session(id);
      if (myGen !== gen.current) return;
      setHistory(s.messages);
      setInfo(s.info);
      if (s.run) attach(s.run.id, myGen); else await finish(myGen);
    } catch (e) {
      if (myGen !== gen.current) return;
      if (e instanceof ApiError && e.status === 404 && runId.current) attach(runId.current, myGen); // nouvelle conversation : fichier pas encore écrit
      else setTimeout(() => { if (myGen === gen.current) void resync(myGen); }, 3000);
    }
  }, [attach, finish]);

  const reset = useCallback(() => {
    gen.current++;
    closeStream();
    sid.current = null; runId.current = null; live.current = null; draftKey.current = null;
    setPending([]);
    setSessionId(null); setCwd(null); setInfo(null); setHistory([]); setRunning(false); setError(null); setLoading(false);
  }, []);

  const openNew = useCallback((dir: string) => {
    reset();
    setCwd(dir);
  }, [reset]);

  const openSession = useCallback(async (id: string) => {
    if (sid.current === id) return;
    reset();
    const myGen = gen.current;
    sid.current = id;
    setSessionId(id);
    setLoading(true);
    try {
      const s = await api.session(id);
      if (myGen !== gen.current) return;
      setHistory(s.messages);
      setInfo(s.info);
      setCwd(s.info?.cwd ?? null);
      if (s.run) attach(s.run.id, myGen);
    } catch (e) {
      if (myGen === gen.current) setError(e instanceof Error ? e.message : 'Erreur');
    } finally {
      if (myGen === gen.current) setLoading(false);
    }
  }, [reset, attach]);

  const queueOffline = async (o: SendOptions): Promise<string> => {
    const key = sid.current ?? (draftKey.current ??= `new-${crypto.randomUUID()}`);
    await outboxAdd({
      id: crypto.randomUUID(), key, cwd: cwd!, sessionId: sid.current ?? undefined, text: o.text,
      files: o.files, model: o.model, effort: o.effort, templates: o.templates, createdAt: Date.now(),
    });
    await loadPending();
    void flushOutbox();   // part tout seul au retour du réseau (Background Sync) ; sinon au prochain passage au premier plan
    return QUEUED;
  };

  const send = useCallback(async (o: SendOptions): Promise<string | null> => {
    if (!cwd) return null;
    setError(null);
    try {
      if (!navigator.onLine) return await queueOffline(o);
      let r;
      try {
        r = await api.startRun({ cwd, sessionId: sid.current ?? undefined, text: o.text, files: o.files, model: o.model, effort: o.effort, templates: o.templates });
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) return await queueOffline(o);
        throw e;
      }
      sid.current = r.sessionId;
      setSessionId(r.sessionId);
      attach(r.runId, gen.current);
      changeRef.current();
      return r.sessionId;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Envoi impossible');
      return null;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd, attach]);

  const key = () => sid.current ?? draftKey.current;
  const loadPending = useCallback(async () => {
    const k = key();
    try { setPending(k ? (await outboxList()).filter((i) => i.key === k) : []); } catch { /* IndexedDB indisponible */ }
  }, []);
  const dropPending = async (id: string) => { await outboxRemove(id).catch(() => {}); await loadPending(); };

  const stop = useCallback(() => { if (runId.current) void api.stop(runId.current); }, []);

  // Retour au premier plan (téléphone déverrouillé) : le flux a peut-être été coupé sans erreur.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible' && sid.current && live.current) void resync(gen.current); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [resync]);

  // Le service worker prévient quand il a envoyé les messages écrits hors connexion.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type !== 'outbox') return;
      const sent = e.data.sent as { key: string; sessionId: string } | undefined;
      if (sent && sent.key === key()) {
        if (sid.current) void resync(gen.current);
        else { draftKey.current = null; startedRef.current(sent.sessionId); }
      }
      void loadPending();
      changeRef.current();
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    const flush = () => { void outboxList().then((l) => { if (l.length) void flushOutbox(); }, () => {}); };
    window.addEventListener('online', flush);
    document.addEventListener('visibilitychange', flush);
    const t = setInterval(flush, 20_000);   // un envoi refusé parce que Claude répondait encore est retenté
    flush();
    return () => { navigator.serviceWorker.removeEventListener('message', onMsg); window.removeEventListener('online', flush); document.removeEventListener('visibilitychange', flush); clearInterval(t); };
  }, [resync, loadPending]);
  useEffect(() => { void loadPending(); }, [sessionId, cwd, loadPending]);

  useEffect(() => () => { closeStream(); cancelAnimationFrame(raf.current); }, []);

  const patchInfo = (p: Partial<SessionInfo>) => setInfo((i) => (i ? { ...i, ...p } : i));

  return { sessionId, cwd, info, history, live: live.current, loading, error, running, pending, dropPending, openSession, openNew, reset, send, stop, patchInfo };
}
