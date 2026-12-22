import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { meta } from './store.js';

export type Block =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'image'; mediaType: string; data: string }
  | { type: 'note'; text: string }      // sortie d'une commande /… (ex. « Compacted »)
  | { type: 'compact'; text: string }   // résumé laissé par /compact
  | { type: 'tool'; id: string; name: string; input: unknown; result?: { text: string; isError: boolean } };
export interface Msg { id: string; role: 'user' | 'assistant'; ts: string | null; blocks: Block[] }

export interface SessionInfo {
  id: string; dir: string; cwd: string; project: string; title: string; firstPrompt: string; lastPrompt: string;
  updatedAt: number; messageCount: number; favorite: boolean; archived: boolean;
  /** Conversation d'origine quand celle-ci est une variante (message modifié ou réponse régénérée). */
  forkOf?: string;
}

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIR_RE = /^[\w.-]+$/;
export const isSessionId = (s: string) => ID_RE.test(s);
export const encodeCwd = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-');

const NOISE = /^<(system-reminder|command-name|command-message|local-command|bash-input|bash-stdout|task-notification)/;
const COMPACT_PREFIX = 'This session is being continued';
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

/** Lignes que Claude Code écrit pour les commandes slash et les compactages : à montrer, pas à cacher. */
function classify(raw: string): { role: 'user' | 'assistant'; block: Block } | 'skip' | null {
  const t = raw.trim();
  let m = /^<command-name>([\s\S]*?)<\/command-name>/.exec(t);
  if (m) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(t)?.[1]?.trim() ?? '';
    return { role: 'user', block: { type: 'text', text: `${m[1].trim()} ${args}`.trim() } };
  }
  m = /^<local-command-stdout>([\s\S]*?)<\/local-command-stdout>$/.exec(t);
  if (m) {
    const out = m[1].replace(ANSI, '').trim();
    return out && !/^Compacted\b/i.test(out) ? { role: 'assistant', block: { type: 'note', text: out } } : 'skip'; // « Compacted » fait doublon avec le séparateur
  }
  if (t.startsWith(COMPACT_PREFIX)) return { role: 'assistant', block: { type: 'compact', text: t } };
  return null;
}

const userText = (c: unknown): string | null => (typeof c === 'string' && !NOISE.test(c.trimStart()) ? c : null);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

interface Summary { cwd: string; aiTitle: string; firstPrompt: string; lastPrompt: string; count: number }
const cache = new Map<string, { key: string; s: Summary }>();

function summarize(file: string): Summary {
  const st = statSync(file);
  const key = `${st.mtimeMs}:${st.size}`;
  const hit = cache.get(file);
  if (hit?.key === key) return hit.s;
  const s: Summary = { cwd: '', aiTitle: '', firstPrompt: '', lastPrompt: '', count: 0 };
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    let o: any;
    try { o = JSON.parse(line); } catch { continue; }
    if (!s.cwd && typeof o.cwd === 'string') s.cwd = o.cwd;
    if (o.type === 'ai-title' && o.aiTitle) s.aiTitle = o.aiTitle;
    if (o.isSidechain || o.isMeta) continue;
    if (o.type === 'user') {
      const t = userText(o.message?.content) ?? (Array.isArray(o.message?.content) ? o.message.content.find((b: any) => b.type === 'text')?.text : null);
      if (t && !NOISE.test(String(t).trimStart()) && !String(t).startsWith(COMPACT_PREFIX)) {
        s.count++;
        if (!s.firstPrompt) s.firstPrompt = clip(t.trim(), 200);
        s.lastPrompt = clip(t.trim(), 200);
      }
    } else if (o.type === 'assistant') s.count++;
  }
  cache.set(file, { key, s });
  return s;
}

const hidden = (cwd: string) => !cwd || cwd.startsWith('/tmp/claude-') || cwd.includes('/.code-ui/');

export function listSessions(): SessionInfo[] {
  const out: SessionInfo[] = [];
  if (!existsSync(config.projectsDir)) return out;
  for (const dir of readdirSync(config.projectsDir)) {
    if (!DIR_RE.test(dir)) continue;
    const dp = path.join(config.projectsDir, dir);
    let files: string[];
    try { files = readdirSync(dp).filter((f) => f.endsWith('.jsonl') && ID_RE.test(f.slice(0, -6))); } catch { continue; }
    for (const f of files) {
      const file = path.join(dp, f);
      try {
        const s = summarize(file);
        if (hidden(s.cwd) || !s.firstPrompt) continue;
        const id = f.slice(0, -6);
        const m = meta.get(id);
        out.push({
          id, dir, cwd: s.cwd, project: path.basename(s.cwd) || s.cwd,
          title: m.title || s.aiTitle || s.firstPrompt, firstPrompt: s.firstPrompt, lastPrompt: s.lastPrompt,
          updatedAt: statSync(file).mtimeMs, messageCount: s.count, favorite: !!m.favorite, archived: !!m.archived, forkOf: m.forkOf,
        });
      } catch { /* fichier en cours d'écriture */ }
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface ProjectInfo { cwd: string; name: string; dir: string; sessions: number; favorites: number; updatedAt: number; exists: boolean }
export function listProjects(): ProjectInfo[] {
  const by = new Map<string, ProjectInfo>();
  for (const s of listSessions()) {
    if (s.archived) continue;
    const p = by.get(s.cwd) ?? { cwd: s.cwd, name: s.project, dir: s.dir, sessions: 0, favorites: 0, updatedAt: 0, exists: existsSync(s.cwd) };
    p.sessions++;
    if (s.favorite) p.favorites++;
    p.updatedAt = Math.max(p.updatedAt, s.updatedAt);
    by.set(s.cwd, p);
  }
  return [...by.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function findSessionFile(id: string): string | null {
  if (!ID_RE.test(id) || !existsSync(config.projectsDir)) return null;
  for (const dir of readdirSync(config.projectsDir)) {
    if (!DIR_RE.test(dir)) continue;
    const f = path.join(config.projectsDir, dir, `${id}.jsonl`);
    if (existsSync(f)) return f;
  }
  return null;
}

export function sessionInfo(id: string): SessionInfo | undefined {
  return listSessions().find((s) => s.id === id);
}

const flatten = (c: unknown): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((b: any) => (b?.type === 'text' ? b.text : b?.type === 'image' ? '[image]' : '')).join('\n') : '';

/** Convertit le .jsonl d'une session en messages d'interface (résultats d'outils rattachés à leur appel). */
export function readMessages(file: string, maxBytes?: number): Msg[] {
  let raw = readFileSync(file);
  if (maxBytes !== undefined) raw = raw.subarray(0, maxBytes);
  const msgs: Msg[] = [];
  const byApiId = new Map<string, Msg>();
  const tools = new Map<string, Extract<Block, { type: 'tool' }>>();
  for (const line of raw.toString('utf8').split('\n')) {
    if (!line) continue;
    let o: any;
    try { o = JSON.parse(line); } catch { continue; }
    if (o.isSidechain || o.isMeta) continue;
    if (o.type === 'assistant' && o.message?.model !== '<synthetic>') {
      const apiId: string = o.message?.id ?? o.uuid;
      let m = byApiId.get(apiId);
      if (!m) { m = { id: apiId, role: 'assistant', ts: o.timestamp ?? null, blocks: [] }; byApiId.set(apiId, m); msgs.push(m); }
      for (const b of o.message?.content ?? []) {
        if (b.type === 'text' && b.text?.trim()) m.blocks.push({ type: 'text', text: b.text });
        else if (b.type === 'thinking') m.blocks.push({ type: 'thinking', text: b.thinking ?? '' });
        else if (b.type === 'tool_use') {
          const t = { type: 'tool' as const, id: b.id, name: b.name, input: b.input };
          tools.set(b.id, t);
          m.blocks.push(t);
        }
      }
    } else if (o.type === 'user') {
      const c = o.message?.content;
      if (typeof c === 'string') {
        const sp = classify(c);
        if (sp) { if (sp !== 'skip') msgs.push({ id: o.uuid, role: sp.role, ts: o.timestamp ?? null, blocks: [sp.block] }); continue; }
      }
      const text = userText(c);
      if (text !== null) { if (text.trim()) msgs.push({ id: o.uuid, role: 'user', ts: o.timestamp ?? null, blocks: [{ type: 'text', text }] }); continue; }
      if (!Array.isArray(c)) continue;
      const blocks: Block[] = [];
      for (const b of c) {
        if (b.type === 'tool_result') {
          const t = tools.get(b.tool_use_id);
          if (t) t.result = { text: clip(flatten(b.content), 20000), isError: !!b.is_error };
        } else if (b.type === 'text' && b.text?.trim() && classify(b.text)) {
          const sp = classify(b.text);
          if (sp && sp !== 'skip') msgs.push({ id: `${o.uuid}-${msgs.length}`, role: sp.role, ts: o.timestamp ?? null, blocks: [sp.block] });
        } else if (b.type === 'text' && b.text?.trim() && !NOISE.test(b.text.trimStart())) blocks.push({ type: 'text', text: b.text });
        else if (b.type === 'image' && b.source?.type === 'base64') blocks.push({ type: 'image', mediaType: b.source.media_type, data: b.source.data });
      }
      if (blocks.length) msgs.push({ id: o.uuid, role: 'user', ts: o.timestamp ?? null, blocks });
    }
  }
  // Claude Code écrit le résumé avant la ligne de la commande : on remet « /compact » au-dessus du séparateur.
  for (let i = 0; i + 1 < msgs.length; i++) {
    const a = msgs[i], b = msgs[i + 1];
    if (a.blocks[0]?.type === 'compact' && b.role === 'user' && b.blocks[0]?.type === 'text' && b.blocks[0].text.startsWith('/')) { msgs[i] = b; msgs[i + 1] = a; i++; }
  }
  return msgs;
}

/** Minuscules et sans accents, en gardant exactement la même longueur (pour retrouver l'extrait dans le texte d'origine). */
export function fold(t: string): string {
  let out = '';
  for (const ch of t) {
    const f = ch.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    out += f.length === ch.length ? f : ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch;
  }
  return out;
}

/** Texte lisible de chaque conversation (messages d'Alice et de Claude, sans le JSON ni les images), gardé en mémoire tant que le fichier ne change pas. */
const textIndex = new Map<string, { mtime: number; size: number; text: string; folded: string }>();
function indexed(s: SessionInfo) {
  const file = path.join(config.projectsDir, s.dir, `${s.id}.jsonl`);
  const st = statSync(file);
  const hit = textIndex.get(s.id);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit;
  const text = readMessages(file)
    .map((m) => m.blocks.map((b) => (b.type === 'text' || b.type === 'compact' ? b.text : '')).filter(Boolean).join('\n'))
    .filter(Boolean)
    .join('\n\n');
  const entry = { mtime: st.mtimeMs, size: st.size, text, folded: fold(text) };
  textIndex.set(s.id, entry);
  return entry;
}

/** Recherche plein texte : tous les mots doivent être présents (n'importe où), sans tenir compte des accents ni des majuscules. */
export function searchSessions(q: string): (SessionInfo & { snippet: string; hits: number })[] {
  const terms = [...new Set(fold(q).split(/\s+/).filter(Boolean))].slice(0, 8);
  if (!terms.length) return [];
  const out: (SessionInfo & { snippet: string; hits: number; byTitle: boolean })[] = [];
  for (const s of listSessions()) {
    const title = fold(`${s.title} ${s.firstPrompt}`);
    const inTitle = terms.every((t) => title.includes(t));
    let snippet = '';
    let hits = 0;
    try {
      const { text, folded } = indexed(s);
      if (!terms.every((t) => folded.includes(t) || title.includes(t))) { if (!inTitle) continue; }
      const first = terms.map((t) => folded.indexOf(t)).filter((i) => i >= 0).sort((a, b) => a - b)[0];
      if (first !== undefined) {
        snippet = (first > 60 ? '…' : '') + text.slice(Math.max(0, first - 60), first + 140).replace(/\s+/g, ' ').trim();
        for (const t of terms) { let i = -1; while ((i = folded.indexOf(t, i + 1)) >= 0 && hits < 999) hits++; }
      }
    } catch { if (!inTitle) continue; }
    if (!snippet && inTitle) snippet = s.firstPrompt;
    out.push({ ...s, snippet, hits, byTitle: inTitle });
  }
  // Titre qui correspond d'abord, puis le plus récent.
  out.sort((a, b) => Number(b.byTitle) - Number(a.byTitle) || b.updatedAt - a.updatedAt);
  return out.slice(0, 50).map(({ byTitle: _t, ...r }) => r);
}

/**
 * Modifier un message ou régénérer une réponse : Claude Code n'écrit qu'à la suite du fichier, on ne peut donc pas réécrire le passé.
 * On copie la conversation jusqu'à juste avant ce message dans une nouvelle conversation ; l'originale reste intacte.
 * Les lignes `last-prompt` sont retirées : elles désignent la fin de l'ancienne conversation.
 */
export function forkBefore(id: string, messageId: string): { id: string; title: string } {
  const file = findSessionFile(id);
  if (!file) throw new Error('Conversation introuvable');
  const target = messageId.replace(/-\d+$/, '');
  const lines = readFileSync(file, 'utf8').split('\n');
  const idx = lines.findIndex((l) => {
    if (!l.includes(target)) return false;
    try { const o = JSON.parse(l); return o.type === 'user' && (o.uuid === messageId || o.uuid === target); } catch { return false; }
  });
  if (idx < 0) throw new Error('Message introuvable');
  const newId = randomUUID();
  const kept = lines.slice(0, idx).filter((l) => l && !l.includes('"type":"last-prompt"')).map((l) => l.split(`"sessionId":"${id}"`).join(`"sessionId":"${newId}"`));
  const out = path.join(path.dirname(file), `${newId}.jsonl`);
  writeFileSync(out, `${kept.join('\n')}\n`, { mode: 0o600 });
  const base = sessionInfo(id);
  return { id: newId, title: base?.title ?? '' };
}
