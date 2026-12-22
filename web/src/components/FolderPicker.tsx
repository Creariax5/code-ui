import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type FsListing } from '../lib/api';
import { Dots, Icon } from './ui';

/** Explorateur de dossiers du serveur : choisir où vit la conversation, ou créer un dossier. */
export function FolderPicker({ start, recents, onPick, onClose }: { start?: string | null; recents: { name: string; cwd: string }[]; onPick: (cwd: string) => void; onClose: () => void }) {
  const [listing, setListing] = useState<FsListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const navRef = useRef<HTMLElement>(null);

  const go = useCallback(async (path?: string, showHidden = hidden) => {
    setLoading(true); setError(null);
    try { setListing(await api.fs(path, showHidden)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Dossier illisible'); }
    finally { setLoading(false); }
  }, [hidden]);

  useEffect(() => { void go(start || undefined); /* ouverture uniquement */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Le chemin déborde sur mobile : on montre toujours le dossier courant, à droite.
  useEffect(() => { navRef.current?.scrollTo({ left: navRef.current.scrollWidth }); }, [listing?.path]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const create = async () => {
    if (!listing || !name.trim()) return;
    setBusy(true); setError(null);
    try {
      const r = await api.mkdir(listing.path, name.trim());
      setName(''); setCreating(false);
      await go(r.path);
    } catch (e) { setError(e instanceof Error ? e.message : 'Création impossible'); }
    finally { setBusy(false); }
  };

  const crumbs = listing ? listing.path.split('/').filter(Boolean) : [];
  const home = listing?.home ?? '';
  const label = (p: string) => (p === home ? 'Accueil' : p.split('/').filter(Boolean).pop() ?? '/');

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Choisir un dossier" className="pb-safe flex h-[88dvh] w-full max-w-xl flex-col rounded-t-3xl bg-white shadow-[0_8px_28px_rgb(0_0_0/0.28)] sm:h-[80vh] sm:rounded-3xl">
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <h2 className="text-lg font-medium">Choisir un dossier</h2>
          <button onClick={onClose} aria-label="Fermer" className="rounded-full p-2 text-ink-2 hover:bg-surface"><Icon name="close" /></button>
        </div>

        <div className="flex gap-2 overflow-x-auto px-5 pb-2 scroll-thin">
          <button onClick={() => void go(home)} className="flex shrink-0 items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[13px] hover:bg-surface"><Icon name="home" size={16} />Accueil</button>
          <button onClick={() => void go('/')} className="shrink-0 rounded-full border border-line px-3 py-1 text-[13px] hover:bg-surface">Racine /</button>
          {recents.slice(0, 6).map((r) => (
            <button key={r.cwd} onClick={() => void go(r.cwd)} className="shrink-0 rounded-full border border-line px-3 py-1 text-[13px] hover:bg-surface">{r.name}</button>
          ))}
        </div>

        <nav ref={navRef} aria-label="Chemin" className="flex items-center gap-0.5 overflow-x-auto border-y border-line-soft px-4 py-2 text-[13px] scroll-thin">
          <button onClick={() => void go('/')} className="shrink-0 rounded px-1.5 py-1 text-blue-dark hover:bg-blue-soft">/</button>
          {crumbs.map((c, i) => {
            const full = `/${crumbs.slice(0, i + 1).join('/')}`;
            return (
              <span key={full} className="flex shrink-0 items-center">
                <Icon name="chevronRight" size={14} className="text-ink-2" />
                <button onClick={() => void go(full)} aria-current={i === crumbs.length - 1 ? 'location' : undefined} className={`rounded px-1.5 py-1 hover:bg-blue-soft ${i === crumbs.length - 1 ? 'font-medium text-ink' : 'text-blue-dark'}`}>{full === home ? '~' : c}</button>
              </span>
            );
          })}
        </nav>

        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {listing?.parent && (
            <button onClick={() => void go(listing.parent!)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-ink-2 hover:bg-surface">
              <Icon name="up" size={20} /><span>Dossier parent</span>
            </button>
          )}
          {loading && <div className="py-8 text-center text-ink-2"><Dots /></div>}
          {!loading && listing?.entries.map((e) => (
            <button key={e.path} onClick={() => void go(e.path)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-surface">
              <Icon name="folder" size={22} className={e.sessions ? 'text-blue' : 'text-ink-2'} />
              <span className="min-w-0 flex-1 truncate">{e.name}</span>
              {e.git && <span className="rounded-full bg-[#f1f3f4] px-2 py-0.5 text-[11px] text-ink-2">git</span>}
              {e.sessions > 0 && <span className="rounded-full bg-blue-soft px-2 py-0.5 text-[11px] font-medium text-blue-dark">{e.sessions} conv.</span>}
              <Icon name="chevronRight" size={18} className="shrink-0 text-ink-2" />
            </button>
          ))}
          {!loading && listing && !listing.entries.length && !listing.denied && <p className="px-4 py-8 text-center text-sm text-ink-2">Aucun sous-dossier ici. Tu peux utiliser ce dossier ou en créer un.</p>}
          {listing?.denied && <p role="alert" className="px-4 py-8 text-center text-sm text-red-dark">Lecture refusée : droits insuffisants pour ce dossier.</p>}
          {listing?.truncated && <p className="px-4 py-2 text-center text-xs text-ink-2">Liste tronquée aux 600 premiers dossiers.</p>}
        </div>

        {error && <p role="alert" className="px-5 pb-1 text-sm text-red-dark">{error}</p>}

        <div className="space-y-2 border-t border-line-soft px-4 pt-3">
          {creating ? (
            <form onSubmit={(e) => { e.preventDefault(); void create(); }} className="flex gap-2">
              <input autoFocus className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom du nouveau dossier" aria-label="Nom du nouveau dossier" autoCapitalize="none" autoCorrect="off" />
              <button className="btn btn-primary shrink-0" disabled={!name.trim() || busy}>Créer</button>
              <button type="button" onClick={() => { setCreating(false); setName(''); }} className="btn btn-outline shrink-0">Annuler</button>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <button onClick={() => setCreating(true)} disabled={!listing || listing.denied} className="flex items-center gap-2 rounded-full px-3 py-2 text-[13px] font-medium text-blue-dark hover:bg-blue-soft"><Icon name="newFolder" size={20} />Nouveau dossier</button>
              <label className="flex items-center gap-2 text-[13px] text-ink-2">
                <input type="checkbox" checked={hidden} onChange={(e) => { setHidden(e.target.checked); void go(listing?.path, e.target.checked); }} />
                Dossiers cachés
              </label>
            </div>
          )}
          <button onClick={() => listing && onPick(listing.path)} disabled={!listing || listing.denied} className="btn btn-primary w-full justify-center py-3">
            <Icon name="check" size={20} />Utiliser « {listing ? label(listing.path) : '…'} »
          </button>
        </div>
      </div>
    </div>
  );
}
