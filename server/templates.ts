import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { RunError } from './runs.js';

/**
 * Un modèle = un simple fichier .md dans ~/.code-ui/templates. Appliqué à un nouveau projet, il est recopié dans le
 * CLAUDE.md du dossier : Claude Code le relit tout seul à chaque tour, y compris après une reprise de la conversation.
 */
const dir = path.join(config.dataDir, 'templates');
mkdirSync(dir, { recursive: true, mode: 0o700 });

const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;
const MAX_BYTES = 100_000;
const BLOCKS = /<!-- code-ui:modele[^>]*-->[\s\S]*?<!-- \/code-ui:modele -->\n?/g;

export const isSlug = (s: string) => SLUG.test(s);
export interface TemplateInfo { slug: string; title: string; description: string; updatedAt: number; size: number }

const file = (slug: string) => path.join(dir, `${slug}.md`);

function describe(slug: string, content: string): { title: string; description: string } {
  const lines = content.split('\n');
  const h = lines.findIndex((l) => /^#\s+\S/.test(l));
  const title = h >= 0 ? lines[h].replace(/^#\s+/, '').trim() : slug;
  const rest = lines.slice(h >= 0 ? h + 1 : 0).map((l) => l.trim());
  const first = rest.find((l) => l && !/^([#>|*-]|```|<!--)/.test(l)) ?? '';
  const description = first.replace(/[*`_]/g, '').slice(0, 160);
  return { title: title.slice(0, 100), description };
}

export function slugify(title: string): string {
  const base = title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56);
  return base || 'modele';
}

export function listTemplates(): TemplateInfo[] {
  const out: TemplateInfo[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.md')) continue;
    const slug = f.slice(0, -3);
    if (!SLUG.test(slug)) continue;
    try {
      const content = readFileSync(file(slug), 'utf8');
      const st = statSync(file(slug));
      out.push({ slug, ...describe(slug, content), updatedAt: st.mtimeMs, size: st.size });
    } catch { /* fichier en cours d'écriture */ }
  }
  return out.sort((a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }));
}

export function getTemplate(slug: string): { slug: string; content: string } {
  if (!SLUG.test(slug) || !existsSync(file(slug))) throw new RunError(404, 'Modèle introuvable');
  return { slug, content: readFileSync(file(slug), 'utf8') };
}

function write(slug: string, content: string) {
  if (!content.trim()) throw new RunError(400, 'Le modèle est vide');
  if (Buffer.byteLength(content) > MAX_BYTES) throw new RunError(413, 'Modèle trop long (100 Ko maximum)');
  const tmp = `${file(slug)}.tmp`;
  writeFileSync(tmp, content.endsWith('\n') ? content : `${content}\n`, { mode: 0o600 });
  renameSync(tmp, file(slug));
}

export function saveTemplate(slug: string, content: string) {
  if (!SLUG.test(slug) || !existsSync(file(slug))) throw new RunError(404, 'Modèle introuvable');
  write(slug, content);
}

export function createTemplate(title: string, content?: string): string {
  const clean = title.trim();
  if (!clean || clean.length > 100) throw new RunError(400, 'Donne un nom au modèle (100 caractères maximum)');
  let slug = slugify(clean);
  for (let i = 2; existsSync(file(slug)); i++) slug = `${slugify(clean).slice(0, 54)}-${i}`;
  const body = content?.trim() ? content : `# ${clean}\nUne phrase qui dit à quoi sert ce modèle.\n\n## Stack\n- \n\n## Design\n- \n\n## Déploiement\n- \n`;
  write(slug, /^#\s+\S/m.test(body) ? body : `# ${clean}\n\n${body}`);
  return slug;
}

export function deleteTemplate(slug: string) {
  if (!SLUG.test(slug) || !existsSync(file(slug))) throw new RunError(404, 'Modèle introuvable');
  rmSync(file(slug));
}

/**
 * Écrit les modèles choisis dans le CLAUDE.md du dossier, un bloc par modèle, dans l'ordre du choix.
 * Les blocs déjà posés par un modèle précédent sont remplacés ; le reste du fichier est conservé.
 */
export function applyTemplates(slugs: string[], cwd: string) {
  if (!slugs.length) return;
  if (cwd === '/' || cwd === config.homeDir) throw new RunError(400, 'Choisis un sous-dossier : un modèle écrit dans ce dossier s’appliquerait à tous les projets en dessous.');
  const blocks = [...new Set(slugs)].map((slug) => `<!-- code-ui:modele nom="${slug}" -->\n${getTemplate(slug).content.trimEnd()}\n<!-- /code-ui:modele -->\n`);
  const target = path.join(cwd, 'CLAUDE.md');
  try {
    const rest = (existsSync(target) ? readFileSync(target, 'utf8') : '').replace(BLOCKS, '').trimEnd();
    writeFileSync(target, `${rest ? `${rest}\n\n` : ''}${blocks.join('\n')}`);
  } catch (e: any) {
    throw new RunError(e?.code === 'EACCES' || e?.code === 'EPERM' ? 403 : 500, 'Impossible d’écrire CLAUDE.md dans ce dossier');
  }
}

// --- Modèles fournis au premier lancement (supprimables ; ils ne reviennent pas) ---
const SEEDS: Record<string, string> = {
  'application-web': `# Application web
Point de départ pour une application web TypeScript.

## Stack
- Backend : Node 22, Fastify 5, zod pour valider toutes les entrées.
- Frontend : React 18, Vite 6, Tailwind CSS 4, TypeScript strict.

## Avant de dire que c'est fini
- Typecheck et build passent, le rendu est vérifié sur mobile et sur ordinateur.
- Aucun secret dans le dépôt : \`.env\` ignoré par git.
`,
};

if (!existsSync(path.join(dir, '.seeded'))) {
  for (const [slug, content] of Object.entries(SEEDS)) if (!existsSync(file(slug))) writeFileSync(file(slug), content, { mode: 0o600 });
  writeFileSync(path.join(dir, '.seeded'), '', { mode: 0o600 });
}
