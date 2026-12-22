import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

/** Pont entre Claude (outils MCP) et l'extension installée dans le navigateur de Florian. */
const TOKEN_FILE = path.join(config.dataDir, 'browser-token');
const EXT_DIR = path.join(config.root, 'extension');
const CONNECTED_MS = 45_000;
const COMMAND_TIMEOUT_MS = 60_000;

mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
if (!existsSync(TOKEN_FILE)) writeFileSync(TOKEN_FILE, randomBytes(32).toString('hex'), { mode: 0o600 });
export const browserToken = readFileSync(TOKEN_FILE, 'utf8').trim();

export function tokenOk(given: unknown): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given), b = Buffer.from(browserToken);
  return a.length === b.length && timingSafeEqual(a, b);
}

interface Cmd { id: string; action: string; params: unknown }
const queue: Cmd[] = [];
const waiters = new Set<(c: Cmd | null) => void>();
const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
let lastSeen = 0;
let extVersion = '';

export const isConnected = () => Date.now() - lastSeen < CONNECTED_MS;
export const status = () => ({ connected: isConnected(), lastSeen: lastSeen || null, version: extVersion || null });

/** Appelé par l'extension : renvoie la prochaine commande (attente longue ~25 s, null si rien). */
export function poll(version: string): Promise<Cmd | null> {
  lastSeen = Date.now();
  extVersion = version;
  const next = queue.shift();
  if (next) return Promise.resolve(next);
  return new Promise((resolve) => {
    const done = (c: Cmd | null) => { clearTimeout(t); waiters.delete(done); lastSeen = Date.now(); resolve(c); };
    const t = setTimeout(() => done(null), 25_000);
    waiters.add(done);
  });
}

export function complete(id: string, ok: boolean, payload: unknown) {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  if (ok) p.resolve(payload); else p.reject(new Error(typeof payload === 'string' ? payload : 'Erreur du navigateur'));
}

/** Envoie une commande à l'extension et attend sa réponse. */
export function send(action: string, params: unknown): Promise<unknown> {
  if (!isConnected()) return Promise.reject(Object.assign(new Error('not_connected'), { code: 'not_connected' }));
  const cmd: Cmd = { id: randomUUID(), action, params };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(cmd.id); reject(new Error('Le navigateur n’a pas répondu à temps')); }, COMMAND_TIMEOUT_MS);
    pending.set(cmd.id, { resolve, reject, timer });
    const w = waiters.values().next().value;
    if (w) w(cmd); else queue.push(cmd);
  });
}

// ---------- Archive .zip de l'extension (sans compression), avec le jeton déjà intégré ----------
function zip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of files) {
    const n = Buffer.from(name), crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    parts.push(local, n, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

export function extensionZip(): Buffer {
  const files = readdirSync(EXT_DIR).filter((f) => !f.startsWith('.')).map((name) => {
    let data = readFileSync(path.join(EXT_DIR, name));
    if (name === 'config.js') data = Buffer.from(`self.CC = ${JSON.stringify({ server: config.publicUrl, token: browserToken })};\n`);
    return { name: `claude-navigateur/${name}`, data };
  });
  return zip(files);
}

export const installUrl = () => `${config.publicUrl}/api/browser/install`;

export function installPage(): string {
  const st = status();
  return `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Extension navigateur</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 20px;color:#1c1b19}a.b{display:inline-block;background:#c15f3c;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600}code{background:#f0eee8;padding:2px 6px;border-radius:5px}li{margin:8px 0}.ok{color:#2e7d32}.ko{color:#b3261e}</style>
<h1>Laisser Claude piloter ce navigateur</h1>
<p class="${st.connected ? 'ok' : 'ko'}">${st.connected ? '✔ Extension connectée' : '✘ Extension non connectée'}</p>
<p><a class="b" href="/api/browser/extension.zip">Télécharger l’extension</a></p>
<ol>
<li>Dézippe le fichier téléchargé (clic droit, « Extraire tout »).</li>
<li>Ouvre <code>chrome://extensions</code> (ou <code>edge://extensions</code>) et active <b>Mode développeur</b> en haut à droite.</li>
<li>Clique <b>Charger l’extension non empaquetée</b> et choisis le dossier <code>claude-navigateur</code>.</li>
<li>C’est fini : l’icône affiche « connecté ». Le jeton est déjà intégré, rien à configurer.</li>
</ol>
<p>Chrome interdit d’installer une extension en un seul clic hors du Chrome Web Store ; c’est la méthode la plus simple sans publier l’extension.</p>
<p>Ne partage jamais ce fichier : il contient la clé qui permet de piloter ton navigateur.</p></html>`;
}
