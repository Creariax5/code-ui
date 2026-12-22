import type { Msg } from './api';

/** Minuscules et sans accents, en gardant la même longueur que le texte d'origine (même règle que le serveur). */
export function fold(t: string): string {
  let out = '';
  for (const ch of t) {
    const f = ch.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    out += f.length === ch.length ? f : ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch;
  }
  return out;
}

export const terms = (q: string) => [...new Set(fold(q).split(/\s+/).filter(Boolean))].slice(0, 8);

const text = (m: Msg) => m.blocks.map((b) => (b.type === 'text' || b.type === 'compact' ? b.text : '')).join('\n');

/** Indices des messages qui contiennent tous les mots recherchés. */
export function findMessages(msgs: Msg[], q: string): number[] {
  const t = terms(q);
  if (!t.length) return [];
  const out: number[] = [];
  msgs.forEach((m, i) => { const f = fold(text(m)); if (t.every((w) => f.includes(w))) out.push(i); });
  return out;
}

/** Surligne les mots dans la page (API CSS Custom Highlight, absente des vieux navigateurs : alors seul le message est mis en évidence). */
export function paintHighlights(root: HTMLElement | null, q: string) {
  const reg = (CSS as any).highlights;
  if (!reg || typeof (window as any).Highlight !== 'function') return;
  reg.delete('find');
  const t = terms(q);
  if (!root || !t.length) return;
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n && ranges.length < 400; n = walker.nextNode()) {
    const f = fold(n.nodeValue ?? '');
    for (const w of t) {
      let i = -1;
      while ((i = f.indexOf(w, i + 1)) >= 0) { const r = new Range(); r.setStart(n, i); r.setEnd(n, i + w.length); ranges.push(r); }
    }
  }
  reg.set('find', new (window as any).Highlight(...ranges));
}
export const clearHighlights = () => (CSS as any).highlights?.delete('find');
