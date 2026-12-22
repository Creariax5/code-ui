import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { RunError } from './runs.js';
import { listProjects } from './sessions.js';

export interface FsEntry { name: string; path: string; sessions: number; git: boolean }
export interface FsListing { path: string; parent: string | null; home: string; entries: FsEntry[]; denied: boolean; truncated: boolean }

const NOISE = new Set(['node_modules', '__pycache__']);
const MAX_ENTRIES = 600;

function resolveDir(p: string): string {
  if (!path.isAbsolute(p)) throw new RunError(400, 'Chemin absolu requis');
  const dir = path.resolve(p);
  let st;
  try { st = statSync(dir); } catch { throw new RunError(404, 'Dossier introuvable'); }
  if (!st.isDirectory()) throw new RunError(400, 'Ce n’est pas un dossier');
  return dir;
}

/** Liste les sous-dossiers d'un dossier (jamais les fichiers), avec le nombre de conversations Claude déjà liées à chacun. */
export function browse(p: string | undefined, showHidden: boolean): FsListing {
  const dir = resolveDir(p || config.homeDir);
  const counts = new Map(listProjects().map((x) => [x.cwd, x.sessions]));
  const entries: FsEntry[] = [];
  let denied = false;
  let truncated = false;
  try {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (!showHidden && (d.name.startsWith('.') || NOISE.has(d.name))) continue;
      const full = path.join(dir, d.name);
      let isDir = d.isDirectory();
      if (!isDir && d.isSymbolicLink()) { try { isDir = statSync(full).isDirectory(); } catch { /* lien cassé */ } }
      if (!isDir) continue;
      if (entries.length >= MAX_ENTRIES) { truncated = true; break; }
      entries.push({ name: d.name, path: full, sessions: counts.get(full) ?? 0, git: existsSync(path.join(full, '.git')) });
    }
  } catch { denied = true; }
  entries.sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base', numeric: true }));
  return { path: dir, parent: dir === path.parse(dir).root ? null : path.dirname(dir), home: config.homeDir, entries, denied, truncated };
}

export function createFolder(parent: string, rawName: string): string {
  const base = resolveDir(parent);
  const name = rawName.trim();
  if (!name || name.length > 100 || /[\/\0]/.test(name) || name === '.' || name === '..') throw new RunError(400, 'Nom de dossier invalide (pas de « / »)');
  const dir = path.join(base, name);
  if (path.dirname(dir) !== base) throw new RunError(400, 'Nom de dossier invalide');
  if (existsSync(dir)) throw new RunError(409, 'Ce dossier existe déjà');
  try { mkdirSync(dir); } catch (e: any) { throw new RunError(e?.code === 'EACCES' || e?.code === 'EPERM' ? 403 : 500, e?.code === 'EACCES' || e?.code === 'EPERM' ? 'Création refusée : droits insuffisants dans ce dossier' : 'Création impossible'); }
  return dir;
}
