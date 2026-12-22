import { useCallback, useEffect, useState } from 'react';
import { api, type TemplateInfo } from '../lib/api';
import { Dots, Icon } from './ui';

function Sheet({ title, onClose, children, tall }: { title: string; onClose: () => void; children: React.ReactNode; tall?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`pb-safe flex w-full max-w-xl flex-col rounded-t-3xl bg-white shadow-[0_8px_28px_rgb(0_0_0/0.28)] sm:rounded-3xl ${tall ? 'h-[92dvh] sm:h-[85vh]' : 'max-h-[80dvh]'}`}>
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <h2 className="text-lg font-medium">{title}</h2>
          <button onClick={onClose} aria-label="Fermer" className="rounded-full p-2 text-ink-2 hover:bg-surface"><Icon name="close" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Choix des modèles d'une nouvelle conversation (plusieurs possibles, appliqués dans l'ordre du choix). */
export function TemplatePicker({ templates, value, onChange, onManage, onClose }: { templates: TemplateInfo[]; value: string[]; onChange: (slugs: string[]) => void; onManage: () => void; onClose: () => void }) {
  const [sel, setSel] = useState<string[]>(value);
  const toggle = (slug: string) => setSel((cur) => (cur.includes(slug) ? cur.filter((x) => x !== slug) : [...cur, slug]));
  return (
    <Sheet title="Choisir les modèles" onClose={onClose}>
      <p className="px-5 pb-2 text-sm text-ink-2">Coches-en un ou plusieurs : ils sont copiés dans le fichier <span className="font-mono text-xs">CLAUDE.md</span> du dossier, et Claude les suit tout au long du projet.</p>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2">
        <button onClick={() => setSel([])} aria-pressed={!sel.length} className={`flex w-full items-start gap-3 rounded-2xl px-3 py-3 text-left ${!sel.length ? 'bg-blue-soft' : 'hover:bg-surface'}`}>
          <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${!sel.length ? 'border-blue bg-blue text-white' : 'border-line'}`}>{!sel.length && <Icon name="check" size={14} />}</span>
          <span><span className="block font-medium">Aucun modèle</span><span className="block text-sm text-ink-2">Claude part de zéro, sans consigne particulière.</span></span>
        </button>
        {templates.map((t) => {
          const rank = sel.indexOf(t.slug);
          const on = rank >= 0;
          return (
            <button key={t.slug} onClick={() => toggle(t.slug)} role="checkbox" aria-checked={on} className={`flex w-full items-start gap-3 rounded-2xl px-3 py-3 text-left ${on ? 'bg-blue-soft' : 'hover:bg-surface'}`}>
              <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-[11px] font-medium ${on ? 'border-blue bg-blue text-white' : 'border-line'}`}>{on && (sel.length > 1 ? rank + 1 : <Icon name="check" size={14} />)}</span>
              <span className="min-w-0">
                <span className="block font-medium">{t.title}</span>
                {t.description && <span className="block text-sm text-ink-2">{t.description}</span>}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2 border-t border-line-soft px-4 pt-3">
        <button onClick={onManage} className="flex items-center gap-2 rounded-full px-3 py-2 text-[13px] font-medium text-blue-dark hover:bg-blue-soft"><Icon name="edit" size={18} />Gérer</button>
        <button onClick={() => { onChange(sel); onClose(); }} className="btn btn-primary flex-1 justify-center py-3">{sel.length ? `Valider (${sel.length})` : 'Valider'}</button>
      </div>
    </Sheet>
  );
}

type View = { kind: 'list' } | { kind: 'edit'; slug: string; title: string } | { kind: 'new' };

/** Liste, création, modification et suppression des modèles (fichiers .md). */
export function TemplatesManager({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [items, setItems] = useState<TemplateInfo[] | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [content, setContent] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setItems((await api.templates()).templates); } catch (e) { setError(e instanceof Error ? e.message : 'Chargement impossible'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const edit = async (t: TemplateInfo) => {
    setError(null); setBusy(true);
    try { setContent((await api.template(t.slug)).content); setView({ kind: 'edit', slug: t.slug, title: t.title }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Lecture impossible'); }
    finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError(null);
    try {
      if (view.kind === 'edit') await api.saveTemplate(view.slug, content);
      else if (view.kind === 'new') await api.createTemplate(title, content.trim() ? content : undefined);
      setView({ kind: 'list' }); setTitle(''); setContent('');
      await load(); onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : 'Enregistrement impossible'); }
    finally { setBusy(false); }
  };
  const remove = async (slug: string) => {
    setBusy(true); setError(null);
    try { await api.deleteTemplate(slug); setConfirmDel(null); await load(); onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Suppression impossible'); }
    finally { setBusy(false); }
  };

  if (view.kind !== 'list') {
    const isNew = view.kind === 'new';
    return (
      <Sheet title={isNew ? 'Nouveau modèle' : view.title} onClose={() => { setView({ kind: 'list' }); setError(null); }} tall>
        <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-3">
          {isNew && <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Nom du modèle, par exemple Site vitrine" aria-label="Nom du modèle" autoFocus />}
          <textarea
            value={content} onChange={(e) => setContent(e.target.value)} spellCheck={false} aria-label="Contenu du modèle en Markdown"
            placeholder={isNew ? 'Décris en Markdown ce que Claude doit suivre : stack, design, authentification, déploiement… (laisse vide pour partir d’un squelette)' : ''}
            className="field min-h-0 flex-1 resize-none font-mono text-[13px] leading-relaxed"
          />
          <p className="text-xs text-ink-2">Un modèle est un fichier Markdown. Le premier titre <span className="font-mono">#</span> sert de nom, la première phrase de description.</p>
          {error && <p role="alert" className="text-sm text-red-dark">{error}</p>}
          <div className="flex gap-2">
            <button onClick={() => { setView({ kind: 'list' }); setError(null); }} className="btn btn-outline">Retour</button>
            <button onClick={() => void save()} disabled={busy || (isNew && !title.trim()) || (!isNew && !content.trim())} className="btn btn-primary flex-1 justify-center">Enregistrer</button>
          </div>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title="Modèles" onClose={onClose} tall>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3">
        {!items && <div className="py-10 text-center text-ink-2"><Dots /></div>}
        {items?.map((t) => (
          <div key={t.slug} className="mb-2 rounded-2xl border border-line-soft p-3">
            <div className="flex items-start gap-3">
              <Icon name="doc" size={22} className="mt-0.5 shrink-0 text-ink-2" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{t.title}</div>
                {t.description && <div className="line-clamp-2 text-sm text-ink-2">{t.description}</div>}
                <div className="mt-0.5 font-mono text-[11px] text-ink-2">{t.slug}.md · {Math.max(1, Math.round(t.size / 1024))} Ko</div>
              </div>
            </div>
            <div className="mt-2 flex justify-end gap-1">
              {confirmDel === t.slug ? (
                <>
                  <span className="mr-1 self-center text-xs text-red-dark">Supprimer définitivement ?</span>
                  <button onClick={() => void remove(t.slug)} disabled={busy} className="rounded-full px-3 py-1.5 text-[13px] font-medium text-red-dark hover:bg-[#fce8e6]">Oui, supprimer</button>
                  <button onClick={() => setConfirmDel(null)} className="rounded-full px-3 py-1.5 text-[13px] hover:bg-surface">Non</button>
                </>
              ) : (
                <>
                  <button onClick={() => void edit(t)} disabled={busy} className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium text-blue-dark hover:bg-blue-soft"><Icon name="edit" size={16} />Modifier</button>
                  <button onClick={() => setConfirmDel(t.slug)} className="rounded-full px-3 py-1.5 text-[13px] text-ink-2 hover:bg-surface">Supprimer</button>
                </>
              )}
            </div>
          </div>
        ))}
        {items && !items.length && <p className="px-4 py-10 text-center text-sm text-ink-2">Aucun modèle. Crée le premier pour réutiliser ta façon de construire une application.</p>}
      </div>
      {error && <p role="alert" className="px-5 pt-2 text-sm text-red-dark">{error}</p>}
      <div className="border-t border-line-soft px-4 pt-3">
        <button onClick={() => { setTitle(''); setContent(''); setError(null); setView({ kind: 'new' }); }} className="btn btn-primary w-full justify-center py-3"><Icon name="plus" size={20} />Nouveau modèle</button>
      </div>
    </Sheet>
  );
}
