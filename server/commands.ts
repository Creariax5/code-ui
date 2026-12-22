import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

/**
 * Commandes slash annoncées par Claude Code au démarrage d'un tour (événements `system` init et commands_changed).
 * On les garde sur disque pour proposer l'autocomplétion dans le chat, sans dépendre d'une liste écrite à la main.
 */
export interface SlashCommand { name: string; description: string }

const file = path.join(config.dataDir, 'commands.json');
let known: SlashCommand[] = [];
try { known = JSON.parse(readFileSync(file, 'utf8')); } catch { /* premier lancement : rempli au premier tour */ }

export function recordCommands(ev: any) {
  if (ev?.type !== 'system') return;
  const byName = new Map(known.map((c) => [c.name, c]));
  if (ev.subtype === 'init' && Array.isArray(ev.slash_commands)) {
    for (const n of ev.slash_commands) if (typeof n === 'string' && n) byName.set(n, byName.get(n) ?? { name: n, description: '' });
  } else if (ev.subtype === 'commands_changed' && Array.isArray(ev.commands)) {
    for (const c of ev.commands) if (typeof c?.name === 'string' && c.name) byName.set(c.name, { name: c.name, description: String(c.description ?? '').replace(/\s+/g, ' ').slice(0, 300) });
  } else return;
  const next = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  if (JSON.stringify(next) === JSON.stringify(known)) return;
  known = next;
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(known), { mode: 0o600 });
  renameSync(tmp, file);
}

export const listCommands = () => known;
