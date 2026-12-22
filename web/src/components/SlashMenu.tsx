import { useEffect, useRef } from 'react';
import type { SlashCommand } from '../lib/api';

/** Commandes utiles ici, avec une description en français. Elles passent en tête de liste. */
export const BUILTIN: Record<string, string> = {
  compact: 'Résume la conversation pour libérer du contexte',
  context: 'Montre la part de contexte utilisée',
  usage: 'Montre la consommation de la session et du forfait',
  init: 'Crée un fichier CLAUDE.md pour ce projet',
  'code-review': 'Relit les changements en cours et signale les bugs',
  'security-review': 'Cherche des failles de sécurité dans les changements',
  simplify: 'Relit et simplifie le code modifié',
  verify: 'Vérifie qu’un changement fait bien ce qu’il doit',
  loop: 'Répète une consigne à intervalle régulier',
  schedule: 'Planifie une tâche récurrente',
  goal: 'Travaille jusqu’à ce qu’une condition soit remplie',
  recap: 'Résume la session en une ligne',
  insights: 'Analyse tes sessions Claude Code',
  doctor: 'Diagnostique l’installation de Claude Code',
  debug: 'Active les journaux de débogage pour cette session',
};

/** Commandes du terminal qui n'ont pas de sens (ou sont risquées) dans ce chat : elles changent l'interface de Claude Code, la session ou ses réglages. */
const HIDDEN = new Set([
  'clear', 'color', 'focus', 'fast', 'model', 'effort', 'config', 'mcp', 'output-style', 'rename', 'autocompact', 'heapdump', 'import', 'list-agents',
  'reload-plugins', 'reload-skills', 'auto-mode-setup', 'team-onboarding', 'plugin-authoring', 'run-skill-generator', 'extra-usage', 'usage-credits',
  'design', 'design-consent', 'design-revoke', 'agents', '__remote-workflow', 'workflow-launch-exec', 'ultrareview',
]);

/** Noms utilisables tels quels : sans espace ni parenthèse, sans doublon « anthropic-skills:xyz ». */
export const usable = (all: SlashCommand[]) => all.filter((c) => /^[\w:.-]+$/.test(c.name) && !HIDDEN.has(c.name) && !c.name.startsWith('anthropic-skills:'));

const short = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export interface SlashState { query: string; items: SlashCommand[] }

/** Commandes proposées pour ce qui est tapé : « / » seul liste tout, « /comp » filtre. Null si ce n'est pas une commande. */
export function slashMatches(draft: string, all: SlashCommand[]): SlashState | null {
  const m = /^\/([\w:-]*)$/.exec(draft); // un chemin comme /home/deploy ne déclenche rien
  if (!m) return null;
  const q = m[1].toLowerCase();
  const rank = (c: SlashCommand) => {
    const n = c.name.toLowerCase();
    return (n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3) * 2 + (BUILTIN[c.name] ? 0 : 1);
  };
  const items = usable(all).filter((c) => c.name.toLowerCase().includes(q)).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  return { query: q, items };
}

export function SlashMenu({ state, index, onPick, onHover }: { state: SlashState; index: number; onPick: (c: SlashCommand) => void; onHover: (i: number) => void }) {
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => { active.current?.scrollIntoView({ block: 'nearest' }); }, [index]);
  return (
    <div role="listbox" aria-label="Commandes" className="scroll-thin absolute bottom-full left-0 right-0 z-30 mb-2 max-h-64 overflow-y-auto rounded-2xl border border-line-soft bg-white py-1 shadow-card">
      {!state.items.length && <div className="px-4 py-3 text-sm text-ink-2">Aucune commande ne commence par <span className="font-mono">/{state.query}</span>.</div>}
      {state.items.map((c, i) => (
        <button
          key={c.name} ref={i === index ? active : undefined} role="option" aria-selected={i === index}
          // pointerdown + preventDefault : le champ garde le focus, le clavier du téléphone ne se ferme pas
          onPointerDown={(e) => { e.preventDefault(); onPick(c); }} onMouseEnter={() => onHover(i)}
          className={`flex w-full flex-col items-start gap-0.5 px-4 py-2 text-left ${i === index ? 'bg-blue-soft' : ''}`}
        >
          <span className="font-mono text-[13px] font-medium text-blue-dark">/{c.name}</span>
          {(BUILTIN[c.name] || c.description) && <span className="w-full truncate text-xs text-ink-2">{short(BUILTIN[c.name] ?? c.description)}</span>}
        </button>
      ))}
    </div>
  );
}
