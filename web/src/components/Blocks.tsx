import { isValidElement, useEffect, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { api, fileUrl, type Block, type FileInfo } from '../lib/api';
import { isOpen } from '../lib/live';
import { Dots, Icon, Spinner } from './ui';

const nodeText = (n: ReactNode): string =>
  typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(nodeText).join('') : isValidElement(n) ? nodeText((n.props as any).children) : '';

export function CopyButton({ text, className = '' }: { text: string; className?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      aria-label="Copier"
      onClick={() => {
        const done = () => { setOk(true); setTimeout(() => setOk(false), 1500); };
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => {});
        else { const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); done(); }
      }}
      className={`rounded-full p-1.5 text-ink-2 hover:bg-black/5 ${className}`}
    >
      <Icon name={ok ? 'check' : 'copy'} size={16} />
    </button>
  );
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const lang = /language-([\w-]+)/.exec(String((isValidElement(children) ? (children.props as any).className : '') ?? ''))?.[1];
  return (
    <div className="my-3 overflow-hidden rounded-xl border border-line-soft bg-surface">
      <div className="flex h-8 items-center justify-between border-b border-line-soft pl-3 pr-1 text-xs text-ink-2">
        <span>{lang ?? 'code'}</span>
        <CopyButton text={nodeText(children).replace(/\n$/, '')} />
      </div>
      <pre className="scroll-thin m-0 overflow-x-auto p-3">{children}</pre>
    </div>
  );
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true }]]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>,
          table: ({ children }) => <div className="tablewrap"><table>{children}</table></div>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

/** Séparateur laissé par /compact : le contexte de Claude est résumé, l'historique reste visible au-dessus. */
export function CompactBlock({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const summary = text.replace(/^This session is being continued[\s\S]*?Summary:\s*/i, '');
  return (
    <div className="my-3">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 text-[13px] text-ink-2">
        <span className="h-px flex-1 bg-line" />
        <span className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-white px-3 py-1.5 font-medium">
          <Icon name="archive" size={16} />Conversation compactée<Icon name="expand" size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
        <span className="h-px flex-1 bg-line" />
      </button>
      {open && (
        <div className="mt-2 rounded-xl border border-line-soft bg-surface px-4 py-3">
          <p className="mb-2 text-xs text-ink-2">Résumé gardé par Claude : c'est tout ce qu'il retient de ce qui précède.</p>
          <Markdown text={summary} />
        </div>
      )}
    </div>
  );
}

export function ThinkingBlock({ text, open }: { text: string; open: boolean }) {
  const [manual, setManual] = useState<boolean | null>(null);
  const expanded = manual ?? open;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return (
    <div className="my-2 rounded-xl border border-line-soft bg-surface">
      <button
        type="button"
        onClick={() => text && setManual(!expanded)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-ink-2"
      >
        <Icon name="bulb" size={16} className={open ? 'text-amber' : ''} />
        <span className="font-medium">{open ? 'Réflexion en cours' : 'Réflexion'}</span>
        {open && <Dots className="text-ink-2" />}
        {!open && words > 0 && <span>{words} mots</span>}
        <span className="flex-1" />
        {text && <Icon name="expand" size={18} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />}
      </button>
      {expanded && text && (
        <div className="scroll-thin max-h-72 overflow-y-auto whitespace-pre-wrap border-t border-line-soft px-3 py-2 text-[13px] italic leading-relaxed text-ink-2">{text}</div>
      )}
    </div>
  );
}

const short = (p: unknown) => String(p ?? '').replace(/^\/home\/deploy\//, '~/');
const firstLine = (s: unknown) => String(s ?? '').split('\n')[0];

interface Summary { icon: string; label: string; detail: string }
function summarize(name: string, input: any): Summary {
  const i = input ?? {};
  switch (name) {
    case 'Bash': return { icon: 'terminal', label: i.description || 'Commande', detail: firstLine(i.command) };
    case 'Read': return { icon: 'file', label: 'Lecture', detail: short(i.file_path) };
    case 'Write': return { icon: 'edit', label: 'Écriture', detail: short(i.file_path) };
    case 'Edit': case 'MultiEdit': return { icon: 'edit', label: 'Modification', detail: short(i.file_path) };
    case 'NotebookEdit': return { icon: 'edit', label: 'Notebook', detail: short(i.notebook_path) };
    case 'Glob': return { icon: 'search', label: 'Recherche de fichiers', detail: String(i.pattern ?? '') };
    case 'Grep': return { icon: 'search', label: 'Recherche', detail: String(i.pattern ?? '') };
    case 'WebFetch': return { icon: 'globe', label: 'Page web', detail: String(i.url ?? '') };
    case 'WebSearch': return { icon: 'globe', label: 'Recherche web', detail: String(i.query ?? '') };
    case 'Task': case 'Agent': return { icon: 'chat', label: 'Sous-agent', detail: String(i.description ?? '') };
    case 'TodoWrite': return { icon: 'list', label: 'Liste de tâches', detail: `${Array.isArray(i.todos) ? i.todos.length : 0} éléments` };
    default: return { icon: 'terminal', label: name.replace(/^mcp__/, '').replace(/__/g, ' : '), detail: firstLine(JSON.stringify(i)).slice(0, 120) };
  }
}

function Diff({ oldText, newText }: { oldText: string; newText: string }) {
  const rows = (t: string, sign: '-' | '+') => t.split('\n').map((l, k) => (
    <div key={`${sign}${k}`} className={sign === '-' ? 'bg-[#fce8e6] text-red-dark' : 'bg-[#e6f4ea] text-green-dark'}>{sign} {l}</div>
  ));
  return <div className="scroll-thin max-h-72 overflow-auto rounded-lg border border-line-soft font-mono text-xs leading-relaxed">{oldText && rows(oldText, '-')}{rows(newText, '+')}</div>;
}

function Pre({ text, max = 4000 }: { text: string; max?: number }) {
  const [full, setFull] = useState(false);
  const shown = full || text.length <= max ? text : `${text.slice(0, max)}…`;
  return (
    <div>
      <pre className="scroll-thin m-0 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line-soft bg-white p-2 font-mono text-xs leading-relaxed">{shown || '(vide)'}</pre>
      {!full && text.length > max && <button onClick={() => setFull(true)} className="mt-1 text-xs text-blue-dark underline">Tout afficher ({Math.round(text.length / 1000)} k)</button>}
    </div>
  );
}

function ToolDetail({ b }: { b: Extract<Block, { type: 'tool' }> }) {
  const i: any = b.input ?? {};
  return (
    <div className="space-y-2 border-t border-line-soft p-3">
      {b.name === 'Bash' && <Pre text={String(i.command ?? '')} />}
      {b.name === 'Edit' && <Diff oldText={String(i.old_string ?? '')} newText={String(i.new_string ?? '')} />}
      {b.name === 'MultiEdit' && Array.isArray(i.edits) && i.edits.map((e: any, k: number) => <Diff key={k} oldText={String(e.old_string ?? '')} newText={String(e.new_string ?? '')} />)}
      {b.name === 'Write' && <Pre text={String(i.content ?? '')} max={2000} />}
      {b.name === 'TodoWrite' && Array.isArray(i.todos) && (
        <ul className="space-y-1 text-[13px]">
          {i.todos.map((t: any, k: number) => (
            <li key={k} className="flex items-start gap-2"><span className={t.status === 'completed' ? 'text-green' : t.status === 'in_progress' ? 'text-blue' : 'text-ink-2'}>{t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '●' : '○'}</span><span className={t.status === 'completed' ? 'text-ink-2 line-through' : ''}>{t.content}</span></li>
          ))}
        </ul>
      )}
      {!['Bash', 'Edit', 'MultiEdit', 'Write', 'TodoWrite'].includes(b.name) && <Pre text={JSON.stringify(b.input, null, 2)} max={2000} />}
      {b.result && (
        <div>
          <div className={`mb-1 text-xs font-medium ${b.result.isError ? 'text-red-dark' : 'text-ink-2'}`}>{b.result.isError ? 'Erreur' : 'Résultat'}</div>
          <Pre text={b.result.text} />
        </div>
      )}
    </div>
  );
}

export function ToolBlock({ b }: { b: Extract<Block, { type: 'tool' }> }) {
  const [open, setOpen] = useState(false);
  const s = summarize(b.name, b.input);
  const running = !b.result;
  const failed = b.result?.isError;
  return (
    <div className={`my-2 rounded-xl border bg-white ${failed ? 'border-[#f5c6c2]' : 'border-line-soft'}`}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-2.5 px-3 py-2 text-left">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-soft text-blue-dark"><Icon name={s.icon} size={14} /></span>
        <span className="shrink-0 text-[13px] font-medium">{s.label}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-2">{s.detail}</span>
        {running ? <Spinner /> : failed ? <span className="text-xs font-medium text-red-dark">Erreur</span> : <Icon name="check" size={16} className="text-green" />}
        <Icon name="expand" size={18} className={`shrink-0 text-ink-2 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <ToolDetail b={b} />}
    </div>
  );
}

// Fichiers « livrables » : médias, documents, archives. Le code et le texte ne sont pas proposés (trop de bruit).
const DELIVERABLE = /(?<![\w./~-])\/[\w.@+%~-]+(?:\/[\w.@+%~ -]+)*\.(?:mp4|m4v|webm|mov|mkv|gif|mp3|wav|m4a|ogg|flac|png|jpe?g|webp|pdf|html?|zip|csv|xlsx|docx|pptx|gz|tar|7z)(?![\w])/gi;
const MAX_CARDS = 6;

function deliverables(blocks: Block[]): string[] {
  const found = new Set<string>();
  const scan = (t: unknown) => { for (const m of String(t ?? '').matchAll(DELIVERABLE)) found.add(m[0]); };
  for (const b of blocks) {
    if (b.type === 'text') scan(b.text);
    else if (b.type === 'tool') {
      if (b.name === 'Write') scan((b.input as any)?.file_path);
      if (b.result && !b.result.isError) scan(b.result.text);
    }
  }
  return [...found].slice(-MAX_CARDS);
}

const size = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} Go` : n > 1e6 ? `${(n / 1e6).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1e3))} Ko`);
const infoCache = new Map<string, FileInfo>();

function FileCard({ f, onImage }: { f: FileInfo; onImage: (src: string) => void }) {
  const src = fileUrl(f.path);
  return (
    <div className="my-2 overflow-hidden rounded-xl border border-line-soft bg-white">
      {f.kind === 'video' && <video src={src} controls playsInline preload="metadata" className="max-h-96 w-full bg-black" />}
      {f.kind === 'audio' && <audio src={src} controls preload="metadata" className="w-full" />}
      {f.kind === 'image' && <img src={src} alt={f.name} loading="lazy" onClick={() => onImage(src)} className="max-h-72 w-full cursor-zoom-in bg-surface object-contain" />}
      <div className="flex items-center gap-2.5 px-3 py-2">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-soft text-blue-dark"><Icon name="file" size={16} /></span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{f.name}</div>
          <div className="truncate text-xs text-ink-2">{size(f.size)} · {short(f.path)}</div>
        </div>
        {f.kind === 'page' && <a href={src} target="_blank" rel="noreferrer noopener" className="btn btn-outline shrink-0"><Icon name="globe" size={16} />Ouvrir</a>}
        <a href={fileUrl(f.path, true)} download={f.name} className="btn btn-outline shrink-0"><Icon name="download" size={16} />Télécharger</a>
      </div>
    </div>
  );
}

/** Fichiers créés par Claude sur le serveur : on ne garde que ceux qui existent vraiment, avec lecteur intégré + téléchargement. */
function FileCards({ blocks, onImage }: { blocks: Block[]; onImage: (src: string) => void }) {
  const paths = deliverables(blocks);
  const key = paths.join('\n');
  const [infos, setInfos] = useState<FileInfo[]>(() => paths.flatMap((p) => infoCache.get(p) ?? []));
  useEffect(() => {
    let live = true;
    Promise.all(paths.map((p) => infoCache.get(p) ?? api.fileInfo(p).then((i) => { infoCache.set(p, i); return i; }, () => null)))
      .then((r) => { if (live) setInfos(r.filter((x): x is FileInfo => !!x)); });
    return () => { live = false; };
  }, [key]);
  const unique = useMemo(() => infos.filter((f, i) => infos.findIndex((g) => g.path === f.path) === i), [infos]);
  return <>{unique.map((f) => <FileCard key={f.path} f={f} onImage={onImage} />)}</>;
}

export function Blocks({ blocks, onImage, files = false }: { blocks: Block[]; onImage: (src: string) => void; files?: boolean }) {
  return (
    <>
      {blocks.map((b, k) => {
        if (b.type === 'text') return <Markdown key={k} text={b.text} />;
        if (b.type === 'thinking') return <ThinkingBlock key={k} text={b.text} open={isOpen(b)} />;
        if (b.type === 'tool') return <ToolBlock key={b.id} b={b} />;
        if (b.type === 'note') return <pre key={k} className="my-2 whitespace-pre-wrap break-words rounded-xl bg-surface px-3 py-2 font-mono text-xs leading-relaxed text-ink-2">{b.text}</pre>;
        if (b.type === 'compact') return <CompactBlock key={k} text={b.text} />;
        const src = `data:${b.mediaType};base64,${b.data}`;
        return <img key={k} src={src} alt="Image jointe" onClick={() => onImage(src)} className="my-1 mr-2 inline-block max-h-52 max-w-full cursor-zoom-in rounded-xl border border-line-soft object-cover" />;
      })}
      {files && <FileCards blocks={blocks} onImage={onImage} />}
    </>
  );
}
