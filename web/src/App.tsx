import { useCallback, useEffect, useState } from 'react';
import { api, setUnauthenticatedHandler, type Me, type Msg, type ProjectInfo, type SessionInfo, type SlashCommand, type TemplateInfo } from './lib/api';
import { useChat } from './hooks/useChat';
import { clearOfflineData } from './lib/outbox';
import { usePwa } from './hooks/usePwa';
import { Chat } from './components/Chat';
import { LoginScreen } from './components/LoginScreen';
import { Sidebar } from './components/Sidebar';
import { Welcome } from './components/Welcome';
import { FolderPicker } from './components/FolderPicker';
import { TemplatePicker, TemplatesManager } from './components/Templates';

type Route = { kind: 'home' } | { kind: 'new'; cwd: string } | { kind: 'session'; id: string };

function parseHash(): Route {
  const h = location.hash.replace(/^#\/?/, '');
  if (h.startsWith('c/')) return { kind: 'session', id: h.slice(2) };
  if (h.startsWith('new/')) return { kind: 'new', cwd: decodeURIComponent(h.slice(4)) };
  return { kind: 'home' };
}
const go = (hash: string) => { location.hash = hash; };

function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const up = () => setOn(true), down = () => setOn(false);
    window.addEventListener('online', up); window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return on;
}

function useRoute() {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

function Shell({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const route = useRoute();
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [drawer, setDrawer] = useState(false);
  const [picker, setPicker] = useState<{ start: string | null } | null>(null);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  const [selected, setSelected] = useState<string[]>([]);   // modèles choisis pour la nouvelle conversation
  const [tplPicker, setTplPicker] = useState(false);
  const [tplManager, setTplManager] = useState(false);
  const [findQ, setFindQ] = useState<string | null>(null);   // mots cherchés dans la barre latérale : repris dans la conversation ouverte

  const refresh = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([api.sessions(), api.projects()]);
      setSessions(s.sessions); setProjects(p.projects); setRunning(new Set(s.running));
    } catch { /* réessaie au prochain tick */ }
  }, []);
  const loadTemplates = useCallback(async () => {
    try {
      const list = (await api.templates()).templates;
      setTemplates(list);
      setSelected((cur) => cur.filter((slug) => list.some((t) => t.slug === slug)));
    } catch { /* la liste des modèles est facultative */ }
  }, []);
  useEffect(() => { void loadTemplates(); }, [loadTemplates]);
  const loadCommands = useCallback(async () => {
    try { setCommands((await api.commands()).commands); } catch { /* menu vide : pas bloquant */ }
  }, []);
  const chat = useChat(refresh, (id) => go(`/c/${id}`));
  // La liste vient de Claude Code lui-même : on la relit au chargement et à la fin de chaque tour.
  useEffect(() => { void loadCommands(); }, [loadCommands, chat.running]);
  const pwa = usePwa();
  const online = useOnline();

  useEffect(() => {
    void refresh();
    const t = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 10_000);
    return () => clearInterval(t);
  }, [refresh]);

  const routeKey = route.kind === 'session' ? route.id : route.kind === 'new' ? `new:${route.cwd}` : 'home';
  useEffect(() => {
    if (route.kind === 'session') void chat.openSession(route.id);
    else if (route.kind === 'new') chat.openNew(route.cwd);
    else chat.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey]);

  const onSend = async (o: Parameters<typeof chat.send>[0]) => {
    const id = await chat.send({ ...o, templates: route.kind === 'new' && selected.length ? selected : undefined });
    if (id !== null) setSelected([]); // les modèles sont désormais écrits dans le dossier du projet
    if (id && route.kind === 'new') go(`/c/${id}`);
    return id;
  };

  /** Modifier un message ou régénérer : copie de la conversation jusqu'avant ce message, puis le texte repart dans la copie. */
  const rerun = async (m: Msg, text: string) => {
    if (!chat.sessionId || !chat.cwd) return;
    const files = m.blocks.flatMap((b, i) => (b.type === 'image' ? [{ name: `image-${i + 1}`, mime: b.mediaType, data: b.data }] : []));
    const f = await api.fork(chat.sessionId, m.id);
    await api.startRun({ cwd: chat.cwd, sessionId: f.sessionId, text, files });
    void refresh();
    go(`/c/${f.sessionId}`);
  };

  const toggleFav = async (s: SessionInfo) => {
    setSessions((cur) => cur.map((x) => (x.id === s.id ? { ...x, favorite: !s.favorite } : x)));
    if (chat.info?.id === s.id) chat.patchInfo({ favorite: !s.favorite });
    await api.patch(s.id, { favorite: !s.favorite }).catch(() => {});
    void refresh();
  };

  const info = chat.info;
  const closeDrawer = () => setDrawer(false);
  const side = (
    <Sidebar
      sessions={sessions} projects={projects} running={running} me={me}
      activeId={route.kind === 'session' ? route.id : null}
      onOpen={(id, q) => { setFindQ(q ?? null); go(`/c/${id}`); }}
      onNew={(cwd) => go(cwd ? `/new/${encodeURIComponent(cwd)}` : '/')}
      onFavorite={toggleFav} onLogout={onLogout} onNavigate={closeDrawer} onTemplates={() => setTplManager(true)} pwa={pwa}
    />
  );

  return (
    <div className="h-app flex overflow-hidden">
      {!online && (
        <div role="status" className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center px-3 pt-[max(env(safe-area-inset-top),0.5rem)]">
          <div className="rounded-full bg-ink px-4 py-1.5 text-[13px] text-white shadow-card">Hors connexion : tes messages partiront au retour du réseau</div>
        </div>
      )}
      <aside className="hidden shrink-0 border-r border-line-soft nav:block">{side}</aside>
      {drawer && (
        <div className="fixed inset-0 z-40 nav:hidden" onClick={closeDrawer}>
          <div className="absolute inset-0 bg-black/40" />
          <div className="relative h-full w-fit shadow-card" onClick={(e) => e.stopPropagation()}>{side}</div>
        </div>
      )}
      {route.kind === 'home' ? (
        <Welcome projects={projects} onPick={(cwd) => go(`/new/${encodeURIComponent(cwd)}`)} onBrowse={() => setPicker({ start: null })} onMenu={() => setDrawer(true)} />
      ) : (
        <Chat
          cwd={chat.cwd} sessionId={chat.sessionId} info={info} isNew={route.kind === 'new' && !chat.sessionId}
          history={chat.history} initialFind={findQ} pending={chat.pending} onDropPending={chat.dropPending} live={chat.live} loading={chat.loading} error={chat.error} running={chat.running}
          onSend={onSend} onRerun={rerun} onStop={chat.stop} onMenu={() => setDrawer(true)} onPickFolder={() => setPicker({ start: chat.cwd })}
          templates={templates} commands={commands} templateSlugs={selected} onPickTemplate={() => setTplPicker(true)}
          onCompact={() => void chat.send({ text: '/compact', files: [] })}
          onPromote={async () => { if (!info) return; await api.promote(info.id).catch(() => {}); chat.patchInfo({ forkOf: undefined }); await refresh(); }}
          onFavorite={() => info && toggleFav(info)}
          onArchive={async () => { if (!info) return; await api.patch(info.id, { archived: !info.archived }); await refresh(); if (!info.archived) go('/'); else chat.patchInfo({ archived: false }); }}
          onRename={async (title) => { if (!info) return; chat.patchInfo({ title }); await api.patch(info.id, { title }); void refresh(); }}
        />
      )}
      {tplPicker && (
        <TemplatePicker
          templates={templates} value={selected}
          onChange={setSelected}
          onManage={() => { setTplPicker(false); setTplManager(true); }}
          onClose={() => setTplPicker(false)}
        />
      )}
      {tplManager && <TemplatesManager onClose={() => setTplManager(false)} onChanged={() => void loadTemplates()} />}
      {picker && (
        <FolderPicker
          start={picker.start}
          recents={projects.filter((p) => p.exists).map((p) => ({ name: p.name, cwd: p.cwd }))}
          onClose={() => setPicker(null)}
          onPick={(cwd) => { setPicker(null); go(`/new/${encodeURIComponent(cwd)}`); }}
        />
      )}
    </div>
  );
}

export default function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const authStatus = new URLSearchParams(location.search).get('auth');

  useEffect(() => {
    setUnauthenticatedHandler(() => setMe({ email: null }));
    api.me().then(setMe, () => setMe({ email: null }));
    if (authStatus) history.replaceState(null, '', location.pathname + location.hash);
  }, []);

  if (me === undefined) return <div className="h-app bg-surface" />;
  if (!me || !me.email) return <LoginScreen status={authStatus} />;
  return <Shell me={me} onLogout={async () => { await api.logout(); void clearOfflineData(); setMe({ email: null }); }} />;
}
