import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { findSessionFile, isSessionId } from './sessions.js';
import { applyTemplates } from './templates.js';
import { recordCommands } from './commands.js';

/** Outils pour piloter le navigateur de l'utilisateur (voir browser-mcp.ts). */
function browserMcpArgs(): string[] {
  const file = path.join(config.dataDir, 'browser-mcp.json');
  const cfg = { mcpServers: { browser: { command: path.join(config.root, 'node_modules/.bin/tsx'), args: [path.join(config.root, 'server/browser-mcp.ts')], env: { CODE_UI_URL: `http://${config.host}:${config.port}`, PATH: process.env.PATH ?? '' } } } };
  writeFileSync(file, JSON.stringify(cfg), { mode: 0o600 });
  return ['--mcp-config', file];
}

export class RunError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface Attachment { name: string; mime: string; data: string }
export interface StartInput { cwd: string; sessionId?: string; text: string; files: Attachment[]; model?: string; effort?: string; templates?: string[] }

type Listener = (seq: number, ev: unknown) => void;
export interface Run {
  id: string; sessionId: string; cwd: string; startedAt: number; done: boolean;
  /** Taille du .jsonl au lancement : l'historique s'arrête là, le tour en cours est rejoué depuis les événements. */
  baselineBytes: number;
  events: unknown[]; subs: Set<Listener>;
  dir: string; claudePid: number | null; offset: number; buf: string; timer: NodeJS.Timeout | null;
}

// Chaque tour est un processus détaché dont la sortie va dans un fichier : si le serveur redémarre, il reprend la lecture.
const runsDir = path.join(config.dataDir, 'runs');
mkdirSync(runsDir, { recursive: true, mode: 0o700 });

const runs = new Map<string, Run>();
const active = new Map<string, Run>();
const IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MODELS = new Set(['opus', 'sonnet', 'haiku', 'fable']);
const MODEL_ID = /^claude-[a-z0-9.-]{3,40}$/;
const validModel = (m?: string): m is string => !!m && (MODELS.has(m) || MODEL_ID.test(m));
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const KEEP_AFTER_DONE_MS = 15 * 60_000;
const DROPPED = new Set(['assistant', 'rate_limit_event']);
const doneListeners: ((run: Run) => void)[] = [];

export const onRunDone = (cb: (run: Run) => void) => { doneListeners.push(cb); };
export const activeSessionIds = () => [...active.keys()];
export const getRun = (id: string) => runs.get(id);
export const activeRunFor = (sessionId: string) => active.get(sessionId);

const f = (run: Run, ext: string) => path.join(run.dir, `${run.id}.${ext}`);

function push(run: Run, ev: unknown) {
  run.events.push(ev);
  const seq = run.events.length - 1;
  for (const s of run.subs) s(seq, ev);
}

export function subscribe(run: Run, since: number, cb: Listener): () => void {
  for (let i = since; i < run.events.length; i++) cb(i, run.events[i]);
  run.subs.add(cb);
  return () => run.subs.delete(cb);
}

function saveUpload(file: Attachment): string {
  const dir = path.join(config.dataDir, 'uploads', randomUUID());
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = path.join(dir, file.name.replace(/[^\w.-]+/g, '_').slice(-80) || 'fichier');
  writeFileSync(p, Buffer.from(file.data, 'base64'), { mode: 0o600 });
  return p;
}

function ingest(run: Run, chunk: string) {
  run.buf += chunk;
  let i: number;
  while ((i = run.buf.indexOf('\n')) >= 0) {
    const line = run.buf.slice(0, i).trim();
    run.buf = run.buf.slice(i + 1);
    if (!line) continue;
    try {
      const ev = JSON.parse(line);
      recordCommands(ev);
      if (DROPPED.has(ev.type) || (ev.type === 'system' && ev.subtype !== 'api_retry')) continue;
      if (ev.parent_tool_use_id) continue; // sous-agents : le résumé arrive dans le résultat de l'outil
      push(run, ev);
    } catch { /* ligne non JSON */ }
  }
}

function readNew(run: Run) {
  let size = 0;
  try { size = statSync(f(run, 'out')).size; } catch { return; }
  if (size <= run.offset) return;
  const fd = openSync(f(run, 'out'), 'r');
  try {
    const b = Buffer.alloc(size - run.offset);
    const n = readSync(fd, b, 0, b.length, run.offset);
    run.offset += n;
    ingest(run, b.subarray(0, n).toString('utf8'));
  } finally { closeSync(fd); }
}

function claudeAlive(run: Run): boolean {
  if (!run.claudePid) { try { run.claudePid = Number(readFileSync(f(run, 'pid'), 'utf8')) || null; } catch { return true; } }
  try { process.kill(run.claudePid!, 0); return true; } catch { return false; }
}

const AUTH_ERROR = /\/login|not logged in|authenticat|oauth|invalid api key|unauthorized|\b401\b|token.{0,30}(expired|revoked|invalid)|credentials/i;

/** Une session Claude expirée ne produit qu'un message cryptique (ou rien) : on dit clairement quoi faire. */
function explainFailure(failure: string, stderr: string): string {
  const raw = (failure || stderr).trim();
  if (AUTH_ERROR.test(raw) || (!raw && !failure)) {
    return `Claude n'est plus connecté à ton compte${raw ? '' : ' (aucune réponse)'}. Ouvre un terminal sur le serveur, lance \`claude\` puis tape /login et valide dans le navigateur. Ensuite renvoie ton message ici, sans redémarrer l'app.${raw ? `\n\nDétail : ${raw.slice(0, 300)}` : ''}`;
  }
  return raw;
}

function tick(run: Run) {
  readNew(run);
  const exited = existsSync(f(run, 'exit'));
  if (!exited && !claudeAlive(run) && existsSync(f(run, 'pid'))) writeFileSync(f(run, 'exit'), '137'); // process tué sans passer par le wrapper
  if (!existsSync(f(run, 'exit'))) return;
  readNew(run);
  const code = Number(readFileSync(f(run, 'exit'), 'utf8').trim()) || 0;
  const result: any = run.events.find((e: any) => e.type === 'result');
  let err = '';
  try { err = readFileSync(f(run, 'err'), 'utf8').slice(-2000).trim(); } catch { /* pas de stderr */ }
  const failure = result ? (result.is_error ? String(result.result ?? '') : '') : code ? err || `claude s'est arrêté (code ${code})` : '';
  if (failure || (!result && !run.events.some((e: any) => e.type === 'stream_event' || e.type === 'user'))) {
    push(run, { type: 'error', message: explainFailure(failure, err) });
  }
  finish(run, code);
}

function watch(run: Run) {
  run.timer = setInterval(() => { try { tick(run); } catch { /* fichier en cours d'écriture */ } }, 150);
}

function finish(run: Run, code: number) {
  if (run.done) return;
  run.done = true;
  if (run.timer) clearInterval(run.timer);
  if (active.get(run.sessionId) === run) active.delete(run.sessionId);
  push(run, { type: 'done', code });
  for (const cb of doneListeners) { try { cb(run); } catch { /* notification best effort */ } }
  setTimeout(() => runs.delete(run.id), KEEP_AFTER_DONE_MS).unref();
}

export function start(input: StartInput): Run {
  if (!path.isAbsolute(input.cwd) || !existsSync(input.cwd) || !statSync(input.cwd).isDirectory()) throw new RunError(400, 'Dossier de projet introuvable');
  let sessionId = input.sessionId;
  let baselineBytes = 0;
  if (sessionId) {
    if (!isSessionId(sessionId)) throw new RunError(400, 'Identifiant de conversation invalide');
    const file = findSessionFile(sessionId);
    if (!file) throw new RunError(404, 'Conversation introuvable');
    baselineBytes = statSync(file).size;
  }
  const id = sessionId ?? randomUUID();
  if (active.has(id)) throw new RunError(409, 'Claude est déjà en train de répondre dans cette conversation');

  // Nouveau projet avec un modèle : il est écrit dans CLAUDE.md avant le lancement, Claude le relira à chaque tour.
  if (!sessionId && input.templates?.length) applyTemplates(input.templates, input.cwd);

  const content: unknown[] = [];
  const paths: string[] = [];
  const shown: unknown[] = [];
  for (const file of input.files) {
    if (IMAGE_MIME.has(file.mime)) {
      content.push({ type: 'image', source: { type: 'base64', media_type: file.mime, data: file.data } });
      shown.push({ type: 'image', mediaType: file.mime, data: file.data });
    } else paths.push(saveUpload(file));
  }
  const text = paths.length ? `${input.text}\n\nFichiers joints (à lire avec tes outils) :\n${paths.map((p) => `- ${p}`).join('\n')}` : input.text;
  if (text.trim()) content.push({ type: 'text', text });
  if (!content.length) throw new RunError(400, 'Message vide');
  shown.push({ type: 'text', text: input.text });

  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
    '--permission-mode', config.permissionMode,
    ...(sessionId ? ['--resume', sessionId] : ['--session-id', id]),
    ...browserMcpArgs(),
    ...(validModel(input.model) ? ['--model', input.model] : []),
    ...(input.effort && EFFORTS.has(input.effort) ? ['--effort', input.effort] : []),
  ];
  const run: Run = { id: randomUUID(), sessionId: id, cwd: input.cwd, startedAt: Date.now(), done: false, baselineBytes, events: [], subs: new Set(), dir: runsDir, claudePid: null, offset: 0, buf: '', timer: null };
  const promptEvent = { type: 'user_prompt', blocks: shown };
  writeFileSync(f(run, 'meta.json'), JSON.stringify({ id: run.id, sessionId: id, cwd: input.cwd, startedAt: run.startedAt, baselineBytes, promptEvent }), { mode: 0o600 });
  writeFileSync(f(run, 'in'), `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`, { mode: 0o600 });
  writeFileSync(f(run, 'out'), '', { mode: 0o600 });

  // Wrapper : lance claude en arrière-plan, note son pid, attend, puis écrit son code de sortie.
  const script = '"$@" < "$RUN_IN" > "$RUN_OUT" 2> "$RUN_ERR" & echo $! > "$RUN_PID"; wait $!; echo $? > "$RUN_EXIT"';
  const child = spawn('/bin/sh', ['-c', script, 'sh', config.claudeBin, ...args], {
    cwd: input.cwd, detached: true, stdio: 'ignore',
    env: { ...process.env, RUN_IN: f(run, 'in'), RUN_OUT: f(run, 'out'), RUN_ERR: f(run, 'err'), RUN_PID: f(run, 'pid'), RUN_EXIT: f(run, 'exit') },
  });
  child.on('error', (e) => { push(run, { type: 'error', message: `Impossible de lancer claude : ${e.message}` }); finish(run, -1); });
  child.unref();

  runs.set(run.id, run);
  active.set(id, run);
  push(run, promptEvent);
  watch(run);
  return run;
}

export function stop(run: Run) {
  if (run.done) return;
  if (!run.claudePid) { try { run.claudePid = Number(readFileSync(f(run, 'pid'), 'utf8')) || null; } catch { /* pas encore démarré */ } }
  const pid = run.claudePid;
  if (!pid) return;
  try { process.kill(pid, 'SIGINT'); } catch { /* déjà terminé */ }
  setTimeout(() => { if (!run.done) { try { process.kill(pid, 'SIGKILL'); } catch { /* déjà terminé */ } } }, 4000).unref();
}

/** Au démarrage du serveur : reprend les tours encore en cours, supprime les fichiers de plus de 24 h. */
export function recover() {
  for (const name of readdirSync(runsDir)) {
    const p = path.join(runsDir, name);
    try {
      if (Date.now() - statSync(p).mtimeMs > 24 * 3600_000) { rmSync(p, { force: true }); continue; }
      if (!name.endsWith('.meta.json')) continue;
      const m = JSON.parse(readFileSync(p, 'utf8'));
      const run: Run = { id: m.id, sessionId: m.sessionId, cwd: m.cwd, startedAt: m.startedAt, done: false, baselineBytes: m.baselineBytes, events: [m.promptEvent], subs: new Set(), dir: runsDir, claudePid: null, offset: 0, buf: '', timer: null };
      const finished = existsSync(f(run, 'exit'));
      runs.set(run.id, run);
      if (!finished) active.set(run.sessionId, run);
      watch(run); // relit tout le fichier de sortie depuis le début, puis suit la fin du tour
    } catch { /* fichier orphelin */ }
  }
}
