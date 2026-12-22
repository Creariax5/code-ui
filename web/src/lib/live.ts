import type { Block, Msg } from './api';

type LiveBlock = Block & { _open?: boolean; _json?: string };
export interface ResultInfo { durationMs: number; outputTokens: number; isError: boolean; text: string }
export interface Live {
  msgs: Msg[];
  byIndex: Map<number, LiveBlock>;
  result: ResultInfo | null;
  error: string | null;
  retry: string | null;
  done: boolean;
  n: number;
}

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
/** Même lecture que sur le serveur : sortie d'une commande slash ou résumé de compactage. */
function slashBlock(raw: string): Block | 'skip' | null {
  const t = raw.trim();
  const m = /^<local-command-stdout>([\s\S]*?)<\/local-command-stdout>$/.exec(t);
  if (m) { const out = m[1].replace(ANSI, '').trim(); return out && !/^Compacted\b/i.test(out) ? { type: 'note', text: out } : 'skip'; }
  if (t.startsWith('This session is being continued')) return { type: 'compact', text: t };
  return null;
}

export const newLive = (): Live => ({ msgs: [], byIndex: new Map(), result: null, error: null, retry: null, done: false, n: 0 });

function findTool(l: Live, id: string) {
  for (let i = l.msgs.length - 1; i >= 0; i--)
    for (const b of l.msgs[i].blocks) if (b.type === 'tool' && b.id === id) return b;
  return undefined;
}

/** Applique un événement `claude -p --output-format stream-json` à l'état du tour en cours (mutation en place). */
export function applyEvent(l: Live, ev: any): void {
  l.n++;
  switch (ev.type) {
    case 'user_prompt':
      l.msgs.push({ id: `live-user-${l.n}`, role: 'user', ts: null, blocks: ev.blocks });
      return;
    case 'stream_event': {
      const e = ev.event;
      l.retry = null;
      if (e.type === 'message_start') {
        l.msgs.push({ id: e.message.id ?? `live-${l.n}`, role: 'assistant', ts: null, blocks: [] });
        l.byIndex.clear();
      } else if (e.type === 'content_block_start') {
        const cur = l.msgs[l.msgs.length - 1];
        if (!cur) return;
        const cb = e.content_block;
        const b: LiveBlock =
          cb.type === 'thinking' ? { type: 'thinking', text: cb.thinking ?? '', _open: true }
          : cb.type === 'tool_use' ? { type: 'tool', id: cb.id, name: cb.name, input: cb.input, _open: true, _json: '' }
          : { type: 'text', text: cb.text ?? '', _open: true };
        cur.blocks.push(b);
        l.byIndex.set(e.index, b);
      } else if (e.type === 'content_block_delta') {
        const b = l.byIndex.get(e.index);
        if (!b) return;
        const d = e.delta;
        if (d.type === 'text_delta' && b.type === 'text') b.text += d.text;
        else if (d.type === 'thinking_delta' && b.type === 'thinking') b.text += d.thinking;
        else if (d.type === 'input_json_delta' && b.type === 'tool') {
          b._json = (b._json ?? '') + d.partial_json;
          try { b.input = JSON.parse(b._json); } catch { /* JSON encore incomplet */ }
        }
      } else if (e.type === 'content_block_stop') {
        const b = l.byIndex.get(e.index);
        if (b) b._open = false;
      }
      return;
    }
    case 'user': {
      const c = ev.message?.content;
      const texts: string[] = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((x: any) => x.type === 'text').map((x: any) => x.text) : [];
      for (const t of texts) {
        const sb = slashBlock(t);
        if (sb && sb !== 'skip') l.msgs.push({ id: `live-slash-${l.n}-${l.msgs.length}`, role: 'assistant', ts: null, blocks: [sb] });
      }
      if (!Array.isArray(c)) return;
      for (const r of c) {
        if (r.type !== 'tool_result') continue;
        const t = findTool(l, r.tool_use_id);
        if (!t) continue;
        const text = typeof r.content === 'string' ? r.content : Array.isArray(r.content) ? r.content.map((x: any) => (x.type === 'text' ? x.text : '[image]')).join('\n') : '';
        t.result = { text: text.length > 20000 ? `${text.slice(0, 20000)}…` : text, isError: !!r.is_error };
      }
      return;
    }
    case 'system':
      if (ev.subtype === 'api_retry') l.retry = `Nouvelle tentative (${ev.attempt ?? '?'}/${ev.max_retries ?? '?'})…`;
      return;
    case 'result':
      l.result = { durationMs: ev.duration_ms ?? 0, outputTokens: ev.usage?.output_tokens ?? 0, isError: !!ev.is_error, text: typeof ev.result === 'string' ? ev.result : '' };
      return;
    case 'error':
      l.error = ev.message;
      return;
    case 'done':
      l.done = true;
      return;
  }
}

/** Ce que Claude est en train de faire, pour l'indicateur sous la conversation. */
export function liveStatus(l: Live): string {
  if (l.retry) return l.retry;
  const first = l.msgs[0]?.blocks[0];
  if (first?.type === 'text' && first.text.trimStart().startsWith('/compact') && l.msgs.length === 1) return 'Compactage de la conversation, quelques secondes';
  const last = l.msgs[l.msgs.length - 1];
  const b = last?.role === 'assistant' ? (last.blocks[last.blocks.length - 1] as LiveBlock | undefined) : undefined;
  if (!b) return 'Claude démarre';
  if (b.type === 'thinking' && b._open) return 'Claude réfléchit';
  if (b.type === 'tool' && !b.result) return b._open ? 'Claude prépare une action' : `Exécution : ${b.name}`;
  if (b.type === 'text' && b._open) return 'Claude écrit';
  return 'Claude travaille';
}

export const isOpen = (b: Block) => !!(b as LiveBlock)._open;
