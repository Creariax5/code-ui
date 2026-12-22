import { useEffect, useMemo, useState } from 'react';
import { api, type ProjectInfo, type SessionInfo } from '../lib/api';
import { relTime } from '../lib/files';
import { Avatar, Dots, Icon, projectColor } from './ui';
import { InstallCard } from './InstallCard';
import type { usePwa } from '../hooks/usePwa';

type Tab = 'recent' | 'fav' | 'projects';

interface Props {
  sessions: SessionInfo[];
  projects: ProjectInfo[];
  running: Set<string>;
  activeId: string | null;
  me: { name?: string | null; email: string | null; picture?: string | null };
  onOpen: (id: string, q?: string) => void;
  onNew: (cwd?: string) => void;
  onFavorite: (s: SessionInfo) => void;
  onLogout: () => void;
  onNavigate: () => void;
  onTemplates: () => void;
  pwa: ReturnType<typeof usePwa>;
}

function Row({ s, p, q, active, running, variants = [], open = false, onToggle }: { s: SessionInfo & { snippet?: string }; p: Props; q?: string; active: boolean; running: boolean; variants?: SessionInfo[]; open?: boolean; onToggle?: () => void }) {
  return (
    <>
    <div className={`group flex items-center rounded-2xl ${active ? 'bg-blue-soft' : 'hover:bg-surface'}`}>
      <button onClick={() => { p.onOpen(s.id, q); p.onNavigate(); }} aria-current={active ? 'page' : undefined} className="min-w-0 flex-1 px-3 py-2 text-left">
        <div className={`truncate text-[14px] ${active ? 'font-medium text-blue-dark' : ''}`}>{s.title}</div>
        <div className="flex items-center gap-1.5 text-xs text-ink-2">
          <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: projectColor(s.project) }} />
          <span className="truncate">{s.project}</span>
          <span>·</span>
          <span className="shrink-0">{running ? <span className="inline-flex items-center gap-1 text-blue-dark">en cours <Dots /></span> : relTime(s.updatedAt)}</span>
        </div>
        {s.snippet && <div className="mt-0.5 truncate text-xs italic text-ink-2">{s.snippet}</div>}
      </button>
      <button onClick={() => p.onFavorite(s)} aria-label={s.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'} aria-pressed={s.favorite} className={`mr-1 rounded-full p-1.5 ${s.favorite ? 'text-amber' : 'text-ink-2 opacity-0 focus:opacity-100 group-hover:opacity-100 max-nav:opacity-40'}`}>
        <Icon name={s.favorite ? 'star' : 'starOff'} size={18} />
      </button>
    </div>
    {variants.length > 0 && (
      <>
        <button onClick={onToggle} aria-expanded={open} className="ml-3 flex items-center gap-1 rounded-full px-2 py-0.5 text-xs text-ink-2 hover:bg-surface">
          <Icon name="expand" size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />{variants.length} variante{variants.length > 1 ? 's' : ''}
        </button>
        {open && (
          <div className="ml-4 border-l border-line-soft pl-1">
            {variants.map((v) => <Row key={v.id} s={v} p={p} active={v.id === p.activeId} running={p.running.has(v.id)} />)}
          </div>
        )}
      </>
    )}
    </>
  );
}

export function Sidebar(p: Props) {
  const [tab, setTab] = useState<Tab>('recent');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<(SessionInfo & { snippet?: string })[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [openProject, setOpenProject] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());

  useEffect(() => {
    const q = query.trim();
    if (!q) { setResults(null); return; }
    setSearching(true);
    const t = setTimeout(() => {
      api.sessions(q).then((r) => setResults(r.sessions), () => setResults([])).finally(() => setSearching(false));
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  const visible = useMemo(() => p.sessions.filter((s) => (showArchived ? s.archived : !s.archived)), [p.sessions, showArchived]);
  // Les variantes (message modifié, réponse régénérée) se rangent sous leur conversation d'origine ; si l'origine n'est pas dans la liste, elles restent à plat.
  const grouped = !results && tab === 'recent';
  const byParent = useMemo(() => {
    const ids = new Set(visible.map((s) => s.id));
    const m = new Map<string, SessionInfo[]>();
    for (const s of visible) if (s.forkOf && ids.has(s.forkOf)) m.set(s.forkOf, [...(m.get(s.forkOf) ?? []), s]);
    return m;
  }, [visible]);
  const list = results ?? (tab === 'fav' ? visible.filter((s) => s.favorite) : grouped ? visible.filter((s) => !(s.forkOf && byParent.get(s.forkOf)?.includes(s))) : visible);
  const row = (s: SessionInfo & { snippet?: string }) => {
    const variants = grouped ? byParent.get(s.id) ?? [] : [];
    const open = openGroups.has(s.id) || variants.some((v) => v.id === p.activeId);
    return (
      <Row
        key={s.id} s={s} p={p} q={results ? query.trim() : undefined} active={s.id === p.activeId}
        running={p.running.has(s.id) || variants.some((v) => p.running.has(v.id))}
        variants={variants} open={open}
        onToggle={() => setOpenGroups((g) => { const n = new Set(g); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n; })}
      />
    );
  };

  return (
    <nav aria-label="Conversations" className="pt-safe flex h-full w-80 max-w-[88vw] flex-col bg-white">
      <div className="flex items-center gap-2.5 px-4 pb-2 pt-4">
        <img src="/logo.png" alt="" width="32" height="32" className="h-8 w-8 rounded-lg" />
        <span className="text-[19px] text-ink-2">Claude <b className="font-medium text-ink">Code</b></span>
      </div>
      <div className="px-3 pb-2">
        <button onClick={() => { p.onNew(); p.onNavigate(); }} className="mb-3 mt-1 flex h-12 w-fit items-center gap-3 rounded-2xl bg-[#c2e7ff] pl-4 pr-6 font-medium text-[#001d35] shadow-card hover:shadow-[0_1px_3px_rgb(60_64_67/0.3),0_4px_8px_3px_rgb(60_64_67/0.15)]">
          <Icon name="plus" size={24} /> Nouvelle conversation
        </button>
        <label className="relative flex items-center">
          <Icon name="search" className="pointer-events-none absolute left-3.5 text-ink-2" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher dans tout" aria-label="Rechercher" className="h-10 w-full rounded-full bg-[#f1f3f4] pl-11 pr-4 text-[14px] focus:bg-white focus:shadow-card focus:outline-none" />
        </label>
      </div>
      {!results && (
        <div className="flex gap-1 px-3 pb-2" role="tablist">
          {([['recent', 'Récents'], ['fav', 'Favoris'], ['projects', 'Projets']] as [Tab, string][]).map(([v, l]) => (
            <button key={v} role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={`h-8 rounded-full px-4 text-[13px] ${tab === v ? 'bg-blue-soft font-medium text-blue-dark' : 'text-ink-2 hover:bg-surface'}`}>{l}</button>
          ))}
        </div>
      )}
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {results && <div className="px-3 pb-1 text-xs text-ink-2">{searching ? 'Recherche…' : `${results.length} résultat${results.length > 1 ? 's' : ''}`}</div>}
        {tab === 'projects' && !results ? (
          p.projects.map((pr) => {
            const open = openProject === pr.cwd;
            const sessions = visible.filter((s) => s.cwd === pr.cwd);
            return (
              <div key={pr.cwd}>
                <div className="flex items-center rounded-2xl hover:bg-surface">
                  <button onClick={() => setOpenProject(open ? null : pr.cwd)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left">
                    <Icon name="folder" className="shrink-0" size={20} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px]">{pr.name}</span>
                      <span className="block truncate text-xs text-ink-2">{pr.sessions} conversation{pr.sessions > 1 ? 's' : ''}{pr.exists ? '' : ' · dossier supprimé'}</span>
                    </span>
                    <Icon name="expand" size={18} className={`text-ink-2 transition-transform ${open ? 'rotate-180' : ''}`} />
                  </button>
                  {pr.exists && <button onClick={() => { p.onNew(pr.cwd); p.onNavigate(); }} aria-label={`Nouvelle conversation dans ${pr.name}`} className="mr-1 rounded-full p-1.5 text-blue-dark hover:bg-blue-soft"><Icon name="plus" size={20} /></button>}
                </div>
                {open && <div className="ml-4 border-l border-line-soft pl-1">{sessions.map(row)}</div>}
              </div>
            );
          })
        ) : (
          <>
            {list.map(row)}
            {!list.length && !searching && (
              <p className="px-4 py-8 text-center text-sm text-ink-2">{results ? 'Aucun résultat.' : tab === 'fav' ? 'Aucun favori. Touche l’étoile d’une conversation pour la garder ici.' : showArchived ? 'Aucune conversation archivée.' : 'Aucune conversation.'}</p>
            )}
          </>
        )}
        {!results && tab !== 'projects' && (
          <button onClick={() => setShowArchived(!showArchived)} className="mt-2 flex items-center gap-2 rounded-full px-4 py-2 text-[13px] text-ink-2 hover:bg-surface">
            <Icon name="archive" size={18} />{showArchived ? 'Retour aux conversations' : 'Voir les archives'}
          </button>
        )}
      </div>
      <button onClick={() => { p.onTemplates(); p.onNavigate(); }} className="mx-3 mb-2 flex items-center gap-3 rounded-2xl px-4 py-2.5 text-left text-[14px] hover:bg-surface">
        <Icon name="doc" size={20} className="text-ink-2" />Modèles
      </button>
      <InstallCard pwa={p.pwa} />
      <div className="flex items-center gap-3 border-t border-line-soft px-4 py-3">
        <Avatar name={p.me.name || p.me.email || '?'} src={p.me.picture} size={32} />
        <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-medium">{p.me.name ?? 'Moi'}</div><div className="truncate text-xs text-ink-2">{p.me.email}</div></div>
        <button onClick={p.onLogout} aria-label="Se déconnecter" className="rounded-full p-2 text-ink-2 hover:bg-surface"><Icon name="logout" size={20} /></button>
      </div>
    </nav>
  );
}
