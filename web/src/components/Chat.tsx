import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import type { SessionInfo, SlashCommand, TemplateInfo } from '../lib/api';
import { SlashMenu, slashMatches } from './SlashMenu';
import type { OutboxItem } from '../lib/outbox';
import { clearHighlights, findMessages, paintHighlights } from '../lib/search';
import { prepareFile, type Pending } from '../lib/files';
import { liveStatus, type Live } from '../lib/live';
import type { Msg } from '../lib/api';
import type { SendOptions } from '../hooks/useChat';
import { Blocks, CopyButton } from './Blocks';
import { useDictation } from '../hooks/useDictation';
import { Dots, Icon, projectColor } from './ui';

const MODELS = [['', 'Modèle par défaut'], ['claude-opus-5-6', 'Opus 5.6'], ['claude-sonnet-5-6', 'Sonnet 5.6'], ['opus', 'Opus'], ['fable', 'Fable'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']] as const;
const EFFORTS = [['', 'Réflexion auto'], ['low', 'Faible'], ['medium', 'Moyenne'], ['high', 'Élevée'], ['xhigh', 'Très élevée'], ['max', 'Maximale']] as const;
/** « envoie » dit seul, comme sa propre phrase en fin de morceau ("...voilà. Envoie le message."). Au milieu d'une phrase, il ne déclenche rien. */
const SEND_CMD = /(?:^|[,.;:!?…]\s+)(?:(?:ok|bon|voilà|c['’]est bon)[\s,]+)?(?:envoie|envoyer)(?:[\s-]+(?:le message|ce message|ça|le|maintenant))?\s*[.!?…]*\s*$/i;
const AUTO_SEND = [['0', 'Désactivé'], ['2', 'Après 2 s de silence'], ['3', 'Après 3 s de silence'], ['5', 'Après 5 s de silence']] as const;
const load = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* stockage indisponible */ } };

interface Props {
  cwd: string | null;
  sessionId: string | null;
  info: SessionInfo | null;
  isNew: boolean;
  history: Msg[];
  initialFind: string | null;
  pending: OutboxItem[];
  onDropPending: (id: string) => void;
  live: Live | null;
  loading: boolean;
  error: string | null;
  running: boolean;
  onSend: (o: SendOptions) => Promise<unknown>;
  /** Refait partir la conversation d'un message (modifié ou identique) dans une copie. */
  onRerun: (m: Msg, text: string) => Promise<void>;
  onStop: () => void;
  onMenu: () => void;
  onPickFolder: () => void;
  templates: TemplateInfo[];
  commands: SlashCommand[];
  templateSlugs: string[];
  onPickTemplate: () => void;
  onFavorite: () => void;
  onArchive: () => void;
  onPromote: () => void;
  onCompact: () => void;
  onRename: (title: string) => void;
}

// `ver` change = redraw : les messages en direct sont modifiés sur place, ceux de l'historique ne bougent jamais.
const PAGE = 30;

const lastUserText = (m: Msg) => m.blocks.filter((b) => b.type === 'text').map((b: any) => b.text).join('\n').replace(ATTACHED, '').trim();
const ATTACHED = /\n\nFichiers joints \(à lire avec tes outils\) :[\s\S]*$/;

interface RowProps {
  m: Msg;
  onImage: (s: string) => void;
  ver?: number;
  /** Modifier ce message (crée une variante de la conversation) ; absent pendant qu'une réponse est en cours. */
  onEdit?: (m: Msg, text: string) => Promise<void>;
  /** Poser de nouveau la question qui précède cette réponse (dernière réponse uniquement). */
  onRegen?: () => Promise<void>;
}

const MessageView = memo(function MessageView({ m, onImage, onEdit, onRegen }: RowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null);
    try { await fn(); setEditing(false); } catch (e) { setErr(e instanceof Error ? e.message : 'Échec'); } finally { setBusy(false); }
  };
  if (m.role === 'user') {
    const text = m.blocks.filter((b) => b.type === 'text').map((b: any) => b.text).join('\n').replace(ATTACHED, '');
    if (editing) {
      return (
        <div className="flex justify-end">
          <div className="w-full max-w-[88%] rounded-2xl border border-blue bg-white p-2 sm:max-w-[75%]">
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus rows={Math.min(10, Math.max(3, draft.split('\n').length))} aria-label="Modifier le message" className="w-full resize-none rounded-xl px-2 py-1 leading-relaxed focus:outline-none" />
            <p className="px-2 text-xs text-ink-2">Ça crée une copie de la conversation, reprise juste avant ce message. L'originale reste intacte.</p>
            {err && <p role="alert" className="px-2 pt-1 text-xs text-red-dark">{err}</p>}
            <div className="mt-1 flex justify-end gap-2">
              <button onClick={() => setEditing(false)} disabled={busy} className="btn btn-outline">Annuler</button>
              <button onClick={() => void run(() => onEdit!(m, draft.trim()))} disabled={busy || !draft.trim()} className="btn btn-primary">{busy ? 'Envoi…' : 'Envoyer'}</button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="group flex items-start justify-end gap-1">
        {onEdit && text && (
          <button onClick={() => { setDraft(text); setEditing(true); }} aria-label="Modifier ce message" className="mt-1.5 rounded-full p-1.5 text-ink-2 opacity-0 transition-opacity hover:bg-black/5 group-hover:opacity-100 max-nav:opacity-60"><Icon name="edit" size={16} /></button>
        )}
        <div className="max-w-[88%] rounded-2xl rounded-br-md bg-blue-soft px-4 py-2.5 text-ink sm:max-w-[75%]">
          <Blocks blocks={m.blocks.filter((b) => b.type === 'image')} onImage={onImage} />
          {text && <div className="whitespace-pre-wrap break-words leading-relaxed">{text}</div>}
        </div>
      </div>
    );
  }
  const text = m.blocks.filter((b) => b.type === 'text').map((b: any) => b.text).join('\n\n');
  return (
    <div className="group">
      <Blocks blocks={m.blocks} onImage={onImage} files />
      {text && (
        <div className="-ml-1.5 mt-1 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 max-nav:opacity-60">
          <CopyButton text={text} />
          {onRegen && <button onClick={() => void run(onRegen)} disabled={busy} aria-label="Régénérer la réponse" title="Régénérer la réponse" className="rounded-full p-1.5 text-ink-2 hover:bg-black/5 disabled:opacity-40"><Icon name="refresh" size={16} /></button>}
          {err && <span role="alert" className="text-xs text-red-dark">{err}</span>}
        </div>
      )}
    </div>
  );
});

export function Chat(p: Props) {
  const [draft, setDraft] = useState('');
  const draftRef = useRef('');   // toujours à jour, même quand l'envoi automatique part avant le prochain rendu
  const updateDraft = (v: string) => { draftRef.current = v; setDraft(v); };
  const [autoSend, setAutoSend] = useState(() => load('code_autosend') || '3');
  const submitRef = useRef<(o?: { fromDictation?: boolean }) => Promise<void>>(async () => {});
  const dictRef = useRef<ReturnType<typeof useDictation> | null>(null);
  const [files, setFiles] = useState<Pending[]>([]);
  const [model, setModel] = useState(() => load('code_model'));
  const [effort, setEffort] = useState(() => load('code_effort'));
  const [queue, setQueue] = useState<(SendOptions & { sid: string | null; previews: string[] })[]>([]);
  const [panel, setPanel] = useState<'opts' | 'more' | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [editing, setEditing] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const dict = useDictation(
    (raw) => {
      let text = raw;
      const cmd = SEND_CMD.exec(raw);
      if (cmd) {
        const lead = /^[.!?…]/.exec(cmd[0])?.[0] ?? '';
        text = raw.slice(0, cmd.index).replace(/[\s,;:]+$/, '') + lead;
      }
      if (text.trim()) {
        // Chaque morceau est transcrit seul : on remet la majuscule quand la phrase précédente est terminée.
        const d = draftRef.current;
        const startsSentence = !d.trim() || /[.!?…]\s*$/.test(d) || /\n\s*$/.test(d);
        const t = startsSentence ? text.charAt(0).toUpperCase() + text.slice(1) : text;
        updateDraft((d && !/\s$/.test(d) ? `${d} ` : d) + t);
      }
      if (cmd) dictRef.current?.stop(true);
    },
    (msg) => setFileErr(msg),
    { autoSendSec: Number(autoSend) || 0, onAutoSend: () => void submitRef.current({ fromDictation: true }) },
  );
  dictRef.current = dict;
  const dictating = dict.recording || dict.pending > 0;

  // Menu des commandes slash : s'ouvre dès qu'on tape « / », se filtre au fil de la frappe.
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashClosed, setSlashClosed] = useState(false);
  const slash = useMemo(() => slashMatches(draft, p.commands), [draft, p.commands]);
  const slashOpen = !!slash && !slashClosed && !dictating;
  useEffect(() => { setSlashIndex(0); setSlashClosed(false); }, [slash?.query, slash === null]);
  const pickSlash = (c: SlashCommand) => { updateDraft(`/${c.name} `); setSlashClosed(true); ta.current?.focus(); };
  // Les panneaux (réglages, menu) se referment au toucher ailleurs ou avec Échap.
  useEffect(() => {
    if (!panel) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPanel(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [panel]);
  const scroller = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const stick = useRef(true);

  const msgs = [...p.history, ...(p.live?.msgs ?? [])];
  // Seuls les derniers messages sont dessinés : une longue conversation ne doit pas figer le téléphone.
  const [shown, setShown] = useState(PAGE);
  useEffect(() => { setShown(PAGE); }, [p.info?.id, p.cwd]);
  const hidden = Math.max(0, msgs.length - shown);
  const visible = hidden ? msgs.slice(hidden) : msgs;
  const showMore = () => {
    const el = scroller.current;
    const before = el ? el.scrollHeight - el.scrollTop : 0;
    stick.current = false;
    setShown((n) => n + PAGE);
    requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - before; }); // reste sur le même message
  };

  // Recherche dans la conversation
  const [find, setFind] = useState<string | null>(null);
  const [cur, setCur] = useState(0);
  const findInput = useRef<HTMLInputElement>(null);
  const jump = useRef(false);
  const matches = useMemo(() => (find ? findMessages(msgs, find) : []), [p.history, p.live?.n, find]); // eslint-disable-line react-hooks/exhaustive-deps
  const hitSet = new Set(matches.map((i) => msgs[i]?.id));
  useEffect(() => { setFind(null); }, [p.sessionId, p.cwd]);   // doit rester avant l'effet suivant : il rouvre la recherche venue de la barre latérale
  useEffect(() => { if (p.initialFind) { setFind(p.initialFind); setCur(0); jump.current = true; } }, [p.initialFind, p.sessionId]);
  useEffect(() => { if (find === null) clearHighlights(); }, [find]);
  const go = (next: number) => { if (!matches.length) return; setCur(((next % matches.length) + matches.length) % matches.length); jump.current = true; };
  useEffect(() => {
    if (find === null || !matches.length || !jump.current) return;
    const idx = matches[Math.min(cur, matches.length - 1)];
    if (msgs.length - idx > shown) { setShown(msgs.length - idx + 5); return; }   // le message est dans la partie repliée : on la déplie d'abord
    jump.current = false;
    stick.current = false;
    const el = scroller.current?.querySelector<HTMLElement>(`[data-mid="${CSS.escape(msgs[idx].id)}"]`);
    el?.scrollIntoView({ block: 'center' });
    paintHighlights(scroller.current, find);
  });
  useEffect(() => { if (find && !jump.current) paintHighlights(scroller.current, find); });

  const busy = p.running;
  const rerunRef = useRef(p.onRerun);
  rerunRef.current = p.onRerun;
  const rerun = useCallback((m: Msg, text: string) => rerunRef.current(m, text), []);
  const canRerun = !busy && !!p.info && !p.loading;
  const lastUser = [...msgs].reverse().find((m) => m.role === 'user' && m.blocks.some((b) => b.type === 'text'));
  const status = p.live ? liveStatus(p.live) : 'Claude démarre';

  // Colle au bas tant que l'utilisateur n'a pas remonté la conversation.
  const sig = `${p.history.length}:${p.live?.n ?? 0}`;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [sig, busy, p.loading]);
  useEffect(() => { stick.current = true; setAtBottom(true); }, [p.info?.id, p.cwd]);

  const onScroll = () => {
    const el = scroller.current!;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stick.current = near;
    setAtBottom(near);
  };

  useEffect(() => { const t = ta.current; if (t) { t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 220)}px`; } }, [draft]);

  const addFiles = useCallback(async (list: FileList | File[]) => {
    setFileErr(null);
    for (const f of Array.from(list)) {
      try { const prepared = await prepareFile(f); setFiles((cur) => [...cur, prepared].slice(0, 10)); }
      catch (e) { setFileErr(e instanceof Error ? e.message : 'Fichier illisible'); }
    }
  }, []);

  const submit = async (o?: { fromDictation?: boolean }) => {
    const text = draftRef.current.trim();
    if ((!text && !files.length) || !p.cwd || (dictating && !o?.fromDictation)) return;
    const sent = { text, files: files.map(({ name, mime, data }) => ({ name, mime, data })), model: model || undefined, effort: effort || undefined };
    if (busy) {
      // Claude répond encore : le message part tout seul à la fin du tour, dans cette conversation uniquement.
      setQueue((q) => [...q, { ...sent, sid: p.sessionId, previews: files.filter((f) => f.preview).map((f) => f.preview!) }]);
      updateDraft(''); setFiles([]);
      return;
    }
    const keep = { draft: draftRef.current, files };
    updateDraft(''); setFiles([]); setPanel(null);
    stick.current = true;
    const ok = await p.onSend(sent);
    if (ok === null) { updateDraft(keep.draft); setFiles(keep.files); }
  };
  submitRef.current = submit;

  // Fin du tour : envoie le premier message en attente (jamais vers une autre conversation).
  const flushing = useRef(false);
  useEffect(() => {
    if (busy || !queue.length || flushing.current || !p.cwd) return;
    const [next, ...rest] = queue;
    setQueue(rest);
    if (next.sid !== p.sessionId) return;
    flushing.current = true;
    stick.current = true;
    const { sid: _sid, previews: _p, ...payload } = next;
    void p.onSend(payload).finally(() => { flushing.current = false; });
  }, [busy, queue, p.sessionId, p.cwd]);
  useEffect(() => { setQueue((q) => q.filter((x) => x.sid === p.sessionId)); }, [p.sessionId]);

  const onKey = (e: React.KeyboardEvent) => {
    if (slashOpen && slash) {
      const n = slash.items.length;
      if (e.key === 'ArrowDown' && n) { e.preventDefault(); setSlashIndex((i) => (i + 1) % n); return; }
      if (e.key === 'ArrowUp' && n) { e.preventDefault(); setSlashIndex((i) => (i - 1 + n) % n); return; }
      if (e.key === 'Escape') { e.preventDefault(); setSlashClosed(true); return; }
      const picked = slash.items[slashIndex];
      // Tab complète toujours ; Entrée complète tant que la commande n'est pas tapée en entier (sinon elle envoie).
      if (picked && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && draft.toLowerCase() !== `/${picked.name.toLowerCase()}`))) { e.preventDefault(); pickSlash(picked); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); void submit(); }
  };
  const onPaste = (e: ClipboardEvent) => {
    const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
    if (imgs.length) { e.preventDefault(); void addFiles(imgs); }
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files); };

  const title = p.isNew ? 'Nouvelle conversation' : p.info?.title ?? 'Conversation';
  const project = p.cwd?.split('/').filter(Boolean).pop() ?? '';

  return (
    <section className="relative flex h-full min-w-0 flex-1 flex-col bg-white" onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)} onDrop={onDrop}>
      {panel && <div className="fixed inset-0 z-20" onPointerDown={() => setPanel(null)} aria-hidden="true" />}
      <header className="pt-safe flex h-14 shrink-0 items-center gap-2 border-b border-line-soft px-2 sm:px-4">
        <button onClick={p.onMenu} aria-label="Menu" className="rounded-full p-2 text-ink-2 hover:bg-surface nav:hidden"><Icon name="menu" /></button>
        <div className="min-w-0 flex-1">
          {editing && p.info ? (
            <input
              autoFocus defaultValue={p.info.title} aria-label="Titre" className="field h-9 py-1 text-[15px]"
              onBlur={(e) => { setEditing(false); if (e.target.value.trim() && e.target.value !== p.info!.title) p.onRename(e.target.value.trim()); }}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditing(false); }}
            />
          ) : p.isNew ? (
            <button className="block max-w-full text-left" onClick={p.onPickFolder} aria-label="Changer le dossier de la conversation">
              <div className="truncate text-[15px] font-medium leading-tight">Nouvelle conversation</div>
              <div className="flex items-center gap-1.5 truncate text-xs text-blue-dark"><Icon name="folder" size={14} /><span className="truncate">{p.cwd?.replace(/^\/home\/deploy/, '~')}</span><Icon name="expand" size={14} /></div>
            </button>
          ) : (
            <button className="block max-w-full text-left disabled:cursor-default disabled:opacity-100" onClick={() => p.info && setEditing(true)} disabled={!p.info} aria-label="Renommer la conversation">
              <div className="truncate text-[15px] font-medium leading-tight">{title}</div>
              <div className="flex items-center gap-1.5 truncate text-xs text-ink-2"><span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: projectColor(project) }} />{project}</div>
            </button>
          )}
        </div>
        {p.info && (
          <>
            <button onClick={() => { setFind(find === null ? '' : null); setTimeout(() => findInput.current?.focus(), 0); }} aria-label="Rechercher dans la conversation" aria-pressed={find !== null} className={`rounded-full p-2 hover:bg-surface ${find !== null ? 'text-blue-dark' : 'text-ink-2'}`}><Icon name="search" /></button>
            <button onClick={p.onFavorite} aria-label={p.info.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'} aria-pressed={p.info.favorite} className={`rounded-full p-2 hover:bg-surface ${p.info.favorite ? 'text-amber' : 'text-ink-2'}`}>
              <Icon name={p.info.favorite ? 'star' : 'starOff'} />
            </button>
            <div className="relative">
              <button onClick={() => setPanel(panel === 'more' ? null : 'more')} aria-label="Plus d’actions" className="rounded-full p-2 text-ink-2 hover:bg-surface"><Icon name="more" /></button>
              {panel === 'more' && (
                <div className="absolute right-0 top-11 z-30 w-60 rounded-xl border border-line-soft bg-white py-1 shadow-card">
                  <button onClick={() => { setPanel(null); setEditing(true); }} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface"><Icon name="edit" size={18} />Renommer</button>
                  <button onClick={() => { setPanel(null); p.onCompact(); }} disabled={busy || !msgs.length} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface"><Icon name="archive" size={18} />Compacter la conversation</button>
                  {p.info.forkOf && <button onClick={() => { setPanel(null); p.onPromote(); }} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface"><Icon name="star" size={18} />Définir comme conversation principale</button>}
                  <button onClick={() => { setPanel(null); p.onArchive(); }} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface"><Icon name={p.info.archived ? 'restore' : 'archive'} size={18} />{p.info.archived ? 'Désarchiver' : 'Archiver'}</button>
                </div>
              )}
            </div>
          </>
        )}
      </header>
      {find !== null && (
        <div className="flex shrink-0 items-center gap-1 border-b border-line-soft bg-white px-3 py-1.5" role="search">
          <input
            ref={findInput} autoFocus value={find} type="search" placeholder="Chercher dans cette conversation" aria-label="Chercher dans la conversation"
            onChange={(e) => { setFind(e.target.value); setCur(0); jump.current = true; }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(cur + (e.shiftKey ? -1 : 1)); } else if (e.key === 'Escape') setFind(null); }}
            className="h-9 min-w-0 flex-1 rounded-full bg-[#f1f3f4] px-4 text-[14px] focus:bg-white focus:shadow-card focus:outline-none"
          />
          <span className="shrink-0 px-1 text-xs tabular-nums text-ink-2">{find.trim() ? (matches.length ? `${Math.min(cur, matches.length - 1) + 1}/${matches.length}` : '0') : ''}</span>
          <button onClick={() => go(cur - 1)} disabled={!matches.length} aria-label="Résultat précédent" className="rounded-full p-1.5 text-ink-2 hover:bg-surface disabled:opacity-40"><Icon name="up" size={20} /></button>
          <button onClick={() => go(cur + 1)} disabled={!matches.length} aria-label="Résultat suivant" className="rounded-full p-1.5 text-ink-2 hover:bg-surface disabled:opacity-40"><Icon name="expand" size={20} /></button>
          <button onClick={() => setFind(null)} aria-label="Fermer la recherche" className="rounded-full p-1.5 text-ink-2 hover:bg-surface"><Icon name="close" size={20} /></button>
        </div>
      )}

      <div ref={scroller} onScroll={onScroll} className="scroll-thin relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto flex max-w-3xl flex-col gap-5 px-3 py-5 sm:px-6">
          {p.loading && <div className="py-10 text-center text-ink-2"><Dots /></div>}
          {!p.loading && !msgs.length && !busy && (
            <div className="py-16 text-center text-ink-2">
              <Icon name="chat" size={40} className="mx-auto text-line" />
              <p className="mt-3 text-lg text-ink">Que veux-tu faire dans <b className="font-medium">{project || 'ce projet'}</b> ?</p>
              <p className="mt-1 text-sm">Claude a accès au dossier <span className="font-mono text-xs">{p.cwd}</span></p>
              {p.isNew && <button onClick={p.onPickFolder} className="btn btn-outline mt-4"><Icon name="folder" size={18} />Changer de dossier</button>}
            </div>
          )}
          {hidden > 0 && (
            <button onClick={showMore} className="btn btn-outline mx-auto">Afficher les {Math.min(PAGE, hidden)} messages précédents ({hidden})</button>
          )}
          {visible.map((m, i) => (
            <div key={m.id} data-mid={m.id} className={hitSet.has(m.id) ? `-mx-2 rounded-2xl px-2 py-1 ${msgs[matches[cur]]?.id === m.id ? 'bg-[#fef7e0] ring-1 ring-[#fbbc04]' : 'bg-[#fef7e0]/50'}` : undefined}>
              <MessageView
                m={m} onImage={setLightbox} ver={hidden + i >= p.history.length ? p.live?.n : undefined}
                onEdit={canRerun && m.role === 'user' ? rerun : undefined}
                onRegen={canRerun && hidden + i === msgs.length - 1 && m.role === 'assistant' && lastUser ? () => rerun(lastUser, lastUserText(lastUser)) : undefined}
              />
            </div>
          ))}
          {busy && (
            <div className="flex items-center gap-2 text-[13px] text-ink-2" role="status" aria-live="polite">
              <span>{status}</span><Dots />
            </div>
          )}
          {p.live?.result && !busy && (
            <div className="text-xs text-ink-2">{Math.max(1, Math.round(p.live.result.durationMs / 1000))} s · {p.live.result.outputTokens} tokens générés</div>
          )}
          {(p.live?.error || p.error) && <div role="alert" className="rounded-xl border border-[#f5c6c2] bg-[#fce8e6] px-4 py-3 text-sm text-red-dark">{p.live?.error ?? p.error}</div>}
        </div>
      </div>

      {!atBottom && (
        <button onClick={() => { const el = scroller.current!; el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); }} aria-label="Aller en bas" className="absolute bottom-32 left-1/2 z-20 -translate-x-1/2 rounded-full border border-line bg-white p-2 shadow-card">
          <Icon name="down" size={20} />
        </button>
      )}

      <div className="pb-safe shrink-0 px-3 pt-2 sm:px-6">
        {p.isNew && (
          <div className="mx-auto mb-2 flex max-w-3xl flex-wrap gap-2">
            <button onClick={p.onPickFolder} className="flex max-w-full items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1.5 text-[13px] hover:bg-surface">
              <Icon name="folder" size={16} className="shrink-0 text-ink-2" /><span className="truncate">{p.cwd?.replace(/^\/home\/deploy/, '~')}</span>
            </button>
            <button onClick={p.onPickTemplate} className={`flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] ${p.templateSlugs.length ? 'border-blue bg-blue-soft text-blue-dark' : 'border-line bg-white hover:bg-surface'}`}>
              <Icon name="doc" size={16} className="shrink-0" /><span className="truncate">{p.templateSlugs.length > 1 ? `${p.templateSlugs.length} modèles` : `Modèle : ${p.templates.find((t) => t.slug === p.templateSlugs[0])?.title ?? 'aucun'}`}</span>
            </button>
          </div>
        )}
        <div className={`relative mx-auto max-w-3xl rounded-3xl border bg-white shadow-card transition-colors ${drag ? 'border-blue bg-blue-soft' : 'border-line'}`}>
          {slashOpen && slash && <SlashMenu state={slash} index={slashIndex} onPick={pickSlash} onHover={setSlashIndex} />}
          {p.pending.length > 0 && (
            <div className="space-y-1 px-3 pt-3" aria-label="Messages hors connexion">
              {p.pending.map((q) => (
                <div key={q.id} className="flex items-center gap-2 rounded-xl bg-[#fef7e0] px-3 py-1.5 text-[13px]">
                  <span className="shrink-0 text-xs font-medium text-[#b06000]">Pas encore envoyé</span>
                  <span className="min-w-0 flex-1 truncate">{q.text || `${q.files.length} fichier${q.files.length > 1 ? 's' : ''}`}</span>
                  <button onClick={() => p.onDropPending(q.id)} aria-label="Annuler ce message" className="rounded-full p-0.5 text-ink-2 hover:bg-white"><Icon name="close" size={16} /></button>
                </div>
              ))}
            </div>
          )}
          {queue.length > 0 && (
            <div className="space-y-1 px-3 pt-3" aria-label="Messages en attente">
              {queue.map((q, k) => (
                <div key={k} className="flex items-center gap-2 rounded-xl bg-blue-soft px-3 py-1.5 text-[13px]">
                  <span className="shrink-0 text-xs font-medium text-blue-dark">En attente</span>
                  <span className="min-w-0 flex-1 truncate">{q.text || `${q.files.length} fichier${q.files.length > 1 ? 's' : ''}`}</span>
                  {q.files.length > 0 && q.text && <Icon name="attach" size={14} className="shrink-0 text-ink-2" />}
                  <button onClick={() => setQueue(queue.filter((_, j) => j !== k))} aria-label="Retirer ce message de la file" className="rounded-full p-0.5 text-ink-2 hover:bg-white"><Icon name="close" size={16} /></button>
                </div>
              ))}
            </div>
          )}
          {files.length > 0 && (
            <div className="flex gap-2 overflow-x-auto px-3 pt-3">
              {files.map((f, k) => (
                <div key={k} className="relative shrink-0">
                  {f.preview ? <img src={f.preview} alt={f.name} className="h-16 w-16 rounded-xl border border-line-soft object-cover" /> : (
                    <div className="flex h-16 w-28 flex-col justify-center rounded-xl border border-line-soft bg-surface px-2 text-xs"><Icon name="file" size={18} className="text-ink-2" /><span className="truncate">{f.name}</span></div>
                  )}
                  <button onClick={() => setFiles(files.filter((_, j) => j !== k))} aria-label={`Retirer ${f.name}`} className="absolute -right-1.5 -top-1.5 rounded-full border border-line bg-white p-0.5 text-ink-2 shadow-card"><Icon name="close" size={14} /></button>
                </div>
              ))}
            </div>
          )}
          {fileErr && <div className="px-4 pt-2 text-xs text-red-dark" role="alert">{fileErr}</div>}
          {dictating && (
            <div className="mx-3 mt-3 flex items-center gap-3 rounded-xl bg-[#fce8e6] px-3 py-2 text-[13px] text-red-dark" role="status" aria-live="polite">
              {dict.recording ? (
                <>
                  <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red" />
                  <span className="w-10 shrink-0 tabular-nums">{Math.floor(dict.seconds / 60)}:{String(dict.seconds % 60).padStart(2, '0')}</span>
                  <span className="flex h-5 flex-1 items-center gap-0.5" aria-hidden="true">
                    {Array.from({ length: 24 }, (_, i) => <span key={i} className="w-1 rounded-full bg-red/70 transition-all" style={{ height: `${Math.max(12, Math.min(100, dict.level * 100 * (0.45 + ((i * 37) % 11) / 14)))}%` }} />)}
                  </span>
                </>
              ) : <span className="flex-1">Transcription en cours…</span>}
              {dict.recording && Number(autoSend) > 0 && dict.quiet >= 1 && <span className="shrink-0 text-xs font-medium">Envoi dans {Math.max(1, Math.ceil(Number(autoSend) - dict.quiet))} s</span>}
              {dict.pending > 0 && dict.recording && !(Number(autoSend) > 0 && dict.quiet >= 1) && <span className="shrink-0 text-xs">transcription…</span>}
              <button onClick={dict.cancel} className="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium hover:bg-white/60">Annuler</button>
            </div>
          )}
          <textarea
            ref={ta} rows={1} value={draft} disabled={!p.cwd}
            onChange={(e) => updateDraft(e.target.value)} onKeyDown={onKey} onPaste={onPaste}
            placeholder={busy ? 'Claude répond : ton message partira ensuite' : 'Écris à Claude'}
            enterKeyHint="send" aria-label="Message"
            className="block max-h-56 w-full resize-none bg-transparent px-4 pb-1 pt-3 text-base leading-relaxed outline-none placeholder:text-ink-2"
          />
          <div className="flex items-center gap-1 px-2 pb-2">
            <input ref={fileInput} type="file" multiple accept="image/*,.pdf,.txt,.md,.json,.csv,.log,.py,.ts,.tsx,.js,.html,.css,.yml,.yaml,.sql" hidden onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ''; }} />
            <button onClick={() => fileInput.current?.click()} aria-label="Joindre un fichier ou une image" className="rounded-full p-2 text-ink-2 hover:bg-surface"><Icon name="attach" /></button>
            <div className="relative">
              <button onClick={() => setPanel(panel === 'opts' ? null : 'opts')} aria-label="Modèle et réflexion" aria-expanded={panel === 'opts'} className={`flex items-center gap-1.5 rounded-full px-2.5 py-2 text-xs hover:bg-surface ${model || effort ? 'text-blue-dark' : 'text-ink-2'}`}>
                <Icon name="tune" size={18} />
                <span className="hidden sm:inline">{MODELS.find(([v]) => v === model)?.[1]}{effort ? ` · ${EFFORTS.find(([v]) => v === effort)?.[1]}` : ''}</span>
              </button>
              {panel === 'opts' && (
                <div className="absolute bottom-12 left-0 z-30 w-60 rounded-2xl border border-line-soft bg-white p-3 shadow-card">
                  <label className="mb-1 block text-xs font-medium text-ink-2">Modèle</label>
                  <select className="field mb-3" value={model} onChange={(e) => { setModel(e.target.value); save('code_model', e.target.value); }}>
                    {MODELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  <label className="mb-1 block text-xs font-medium text-ink-2">Envoi automatique à la dictée</label>
                  <select className="field mb-1" value={autoSend} onChange={(e) => { setAutoSend(e.target.value); save('code_autosend', e.target.value); }}>
                    {AUTO_SEND.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  <p className="mb-3 text-xs text-ink-2">Finir par « envoie » (dit seul, en fin de phrase) envoie aussi.</p>
                  <label className="mb-1 block text-xs font-medium text-ink-2">Niveau de réflexion</label>
                  <select className="field" value={effort} onChange={(e) => { setEffort(e.target.value); save('code_effort', e.target.value); }}>
                    {EFFORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              )}
            </div>
            <span className="flex-1" />
            <button
              onClick={() => (dict.recording ? dict.stop() : void dict.start())}
              aria-label={dict.recording ? 'Arrêter la dictée' : 'Dicter un message'} aria-pressed={dict.recording}
              className={`rounded-full p-2 ${dict.recording ? 'bg-red text-white hover:bg-red-dark' : 'text-ink-2 hover:bg-surface'}`}
            ><Icon name="mic" /></button>
            {busy && (
              <button onClick={p.onStop} aria-label="Arrêter Claude" className="flex h-10 w-10 items-center justify-center rounded-full bg-ink text-white hover:bg-black"><Icon name="stop" size={20} /></button>
            )}
            {(!busy || draft.trim() || files.length > 0) && (
              <button onClick={() => void submit()} disabled={(!draft.trim() && !files.length) || !p.cwd || dictating} aria-label={busy ? 'Mettre en file d’attente' : 'Envoyer'} className="ml-1 flex h-10 w-10 items-center justify-center rounded-full bg-blue text-white hover:bg-blue-dark"><Icon name={busy ? 'plus' : 'send'} size={20} /></button>
            )}
          </div>
        </div>
      </div>

      {lightbox && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="" className="max-h-full max-w-full rounded-lg" />
          <button className="absolute right-4 top-4 rounded-full bg-white/90 p-2" aria-label="Fermer"><Icon name="close" /></button>
        </div>
      )}
    </section>
  );
}
