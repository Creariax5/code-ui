import { existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { z, ZodError } from 'zod';
import { AuthError, authUrl, signIn } from './auth.js';
import { config } from './config.js';
import { COOKIE, cookieHeader, readCookie, signSession, verifySession } from './session.js';
import { activeRunFor, activeSessionIds, getRun, onRunDone, recover, RunError, start, stop, subscribe } from './runs.js';
import { browse, createFolder } from './fsbrowse.js';
import { fileInfo, openFile } from './files.js';
import { listCommands } from './commands.js';
import { createTemplate, deleteTemplate, getTemplate, isSlug, listTemplates, saveTemplate } from './templates.js';
import { notifyRunDone, publicKey, subscribePush, unsubscribePush } from './push.js';
import { findSessionFile, forkBefore, isSessionId, listProjects, listSessions, readMessages, searchSessions, sessionInfo } from './sessions.js';
import { meta, profile } from './store.js';
import * as browser from './browser.js';
import { tokenOk } from './browser.js';

declare module 'fastify' { interface FastifyRequest { email: string } }

const app = Fastify({ logger: { level: 'info' }, trustProxy: true, bodyLimit: 60 * 1024 * 1024 });
app.decorateRequest('email', '');

const TOKEN_PATHS = ['/api/browser/poll', '/api/browser/result', '/api/browser/cmd'];
const PUBLIC = ['/api/auth/me', '/api/auth/google/start', '/api/auth/google/callback', '/api/auth/logout'];
app.addHook('onRequest', async (req, reply) => {
  // On se base sur la route réellement trouvée, pas sur l'URL brute : « /%61pi/... » atteint les mêmes routes que « /api/... ».
  const p = req.routeOptions.url;
  if (!p?.startsWith('/api/')) return;
  const email = verifySession(readCookie(req.headers.cookie, COOKIE));
  if (email) req.email = email;
  else if (TOKEN_PATHS.includes(p)) { if (!tokenOk(req.headers['x-browser-token'])) return reply.code(401).send({ error: 'Jeton invalide' }); }
  else if (!PUBLIC.includes(p)) return reply.code(401).send({ error: 'Connexion requise', code: 'UNAUTHENTICATED' });
});

app.setErrorHandler((err: any, _req, reply) => {
  if (err instanceof ZodError) return reply.code(400).send({ error: err.issues.map((i) => i.message).join(', ') });
  if (err instanceof RunError || err instanceof AuthError) return reply.code(err.status).send({ error: err.message });
  app.log.error(err);
  return reply.code(err.statusCode && err.statusCode < 500 ? err.statusCode : 500).send({ error: err.statusCode === 413 ? 'Fichiers trop volumineux' : 'Erreur interne' });
});

// Audio brut (WAV 16 kHz) envoyé par le navigateur : corps conservé tel quel pour le relayer au service de transcription.
app.addContentTypeParser(/^audio\//, { parseAs: 'buffer', bodyLimit: 40 * 1024 * 1024 }, (_req, body, done) => done(null, body));
const STT_URL = process.env.STT_URL ?? 'http://127.0.0.1:8188';

const uuid = z.string().refine(isSessionId, 'Identifiant invalide');

await app.register(async (api) => {
  // --- Connexion Google (identique au kanban, restreinte à un seul email) ---
  api.get('/auth/me', async (req) => ({ email: req.email || null, ...(req.email ? profile.get() : {}) }));
  api.get('/auth/google/start', async (_req, reply) => reply.redirect(authUrl()));
  api.post('/auth/logout', async (_req, reply) => reply.header('set-cookie', cookieHeader('', 0)).code(204).send());
  api.get('/auth/google/callback', async (req, reply) => {
    const q = z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() }).parse(req.query);
    if (q.error || !q.code || !q.state) return reply.redirect('/?auth=denied');
    try {
      const p = await signIn(q.code, q.state);
      profile.set({ name: p.name, picture: p.picture });
      return reply.header('set-cookie', cookieHeader(signSession(p.email))).redirect('/?auth=ok');
    } catch (e) {
      req.log.warn(e);
      return reply.redirect(e instanceof AuthError && e.status === 403 ? '/?auth=forbidden' : '/?auth=error');
    }
  });

  // --- Projets et conversations ---
  api.get('/projects', async () => ({ projects: listProjects(), running: activeSessionIds() }));
  api.post('/projects', async (req, reply) => {
    const { name } = z.object({ name: z.string().regex(/^[\w][\w .-]{0,60}$/, 'Nom invalide (lettres, chiffres, espaces, - _ .)') }).parse(req.body);
    const dir = path.join(config.homeDir, name.trim());
    if (existsSync(dir)) throw new RunError(409, 'Ce dossier existe déjà');
    mkdirSync(dir, { recursive: true });
    return reply.code(201).send({ cwd: dir });
  });
  api.get('/sessions', async (req) => {
    const { q } = z.object({ q: z.string().max(200).optional() }).parse(req.query);
    return { sessions: q ? searchSessions(q) : listSessions(), running: activeSessionIds() };
  });
  api.get<{ Params: { id: string } }>('/sessions/:id', async (req) => {
    const id = uuid.parse(req.params.id);
    const file = findSessionFile(id);
    if (!file) throw new RunError(404, 'Conversation introuvable');
    const run = activeRunFor(id);
    return {
      info: sessionInfo(id) ?? null,
      messages: readMessages(file, run?.baselineBytes),
      run: run ? { id: run.id, startedAt: run.startedAt } : null,
    };
  });
  api.patch<{ Params: { id: string } }>('/sessions/:id', async (req) => {
    const id = uuid.parse(req.params.id);
    if (!findSessionFile(id)) throw new RunError(404, 'Conversation introuvable');
    const p = z.object({ favorite: z.boolean().optional(), archived: z.boolean().optional(), title: z.string().max(120).optional() }).parse(req.body);
    return meta.patch(id, p);
  });

  api.post<{ Params: { id: string } }>('/sessions/:id/fork', async (req, reply) => {
    const id = uuid.parse(req.params.id);
    const b = z.object({ messageId: z.string().min(1).max(100) }).parse(req.body);
    if (activeRunFor(id)) throw new RunError(409, 'Claude répond encore dans cette conversation : attends la fin ou arrête-le');
    let f;
    try { f = forkBefore(id, b.messageId); } catch (e) { throw new RunError(404, e instanceof Error ? e.message : 'Copie impossible'); }
    // Les variantes se rangent sous la conversation d'origine (même celle d'une variante de variante).
    meta.patch(f.id, { forkOf: meta.get(id).forkOf ?? id, ...(f.title ? { title: `Variante · ${f.title.replace(/^Variante · /, '')}`.slice(0, 120) } : {}) });
    return reply.code(201).send({ sessionId: f.id });
  });

  // La variante devient la conversation principale : l'ancienne principale et les autres variantes passent dessous.
  api.post<{ Params: { id: string } }>('/sessions/:id/promote', async (req, reply) => {
    const id = uuid.parse(req.params.id);
    const root = meta.get(id).forkOf;
    if (!root) throw new RunError(400, 'Cette conversation est déjà une conversation principale');
    for (const s of listSessions()) if (s.id === root || s.forkOf === root) meta.patch(s.id, { forkOf: id });
    meta.patch(id, { forkOf: '' });
    return reply.code(204).send();
  });

  // --- Exécution de Claude ---
  // Envois hors connexion rejoués par le téléphone : si la réponse s'est perdue, le renvoi ne relance pas Claude une 2e fois.
  const sentOnce = new Map<string, { runId: string; sessionId: string }>();
  api.post('/runs', async (req, reply) => {
    const b = z.object({
      clientId: z.string().max(100).optional(),
      cwd: z.string().min(1),
      sessionId: uuid.optional(),
      text: z.string().max(200_000),
      files: z.array(z.object({ name: z.string().max(200), mime: z.string().max(100), data: z.string() })).max(10).default([]),
      model: z.string().optional(),
      effort: z.string().optional(),
      templates: z.array(z.string().refine(isSlug, 'Modèle invalide')).max(10).optional(),
    }).parse(req.body);
    const again = b.clientId ? sentOnce.get(b.clientId) : undefined;
    if (again) return reply.code(201).send(again);
    const run = start(b);
    const out = { runId: run.id, sessionId: run.sessionId };
    if (b.clientId) { sentOnce.set(b.clientId, out); if (sentOnce.size > 200) sentOnce.delete(sentOnce.keys().next().value!); }
    return reply.code(201).send(out);
  });
  api.get<{ Params: { id: string } }>('/runs/:id/events', async (req, reply) => {
    const run = getRun(req.params.id);
    if (!run) throw new RunError(404, 'Exécution terminée ou inconnue');
    const since = z.coerce.number().int().min(0).catch(0).parse((req.query as any).since);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const unsub = subscribe(run, since, (seq, ev) => {
      res.write(`id: ${seq}\ndata: ${JSON.stringify(ev)}\n\n`);
      if ((ev as any).type === 'done') res.end();
    });
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    req.raw.on('close', () => { clearInterval(ping); unsub(); });
  });
  // --- Commandes slash connues (autocomplétion) ---
  api.get('/commands', async () => ({ commands: listCommands() }));

  // --- Modèles (fichiers .md) ---
  api.get('/templates', async () => ({ templates: listTemplates() }));
  api.get<{ Params: { slug: string } }>('/templates/:slug', async (req) => getTemplate(req.params.slug));
  api.post('/templates', async (req, reply) => {
    const b = z.object({ title: z.string().min(1).max(100), content: z.string().max(100_000).optional() }).parse(req.body);
    return reply.code(201).send({ slug: createTemplate(b.title, b.content) });
  });
  api.put<{ Params: { slug: string } }>('/templates/:slug', async (req, reply) => {
    saveTemplate(req.params.slug, z.object({ content: z.string().max(100_000) }).parse(req.body).content);
    return reply.code(204).send();
  });
  api.delete<{ Params: { slug: string } }>('/templates/:slug', async (req, reply) => {
    deleteTemplate(req.params.slug);
    return reply.code(204).send();
  });

  // --- Explorateur de dossiers (choix du dossier d'une nouvelle conversation) ---
  api.get('/fs', async (req) => {
    const q = z.object({ path: z.string().max(1000).optional(), hidden: z.enum(['0', '1']).optional() }).parse(req.query);
    return browse(q.path, q.hidden === '1');
  });
  api.post('/fs/mkdir', async (req, reply) => {
    const b = z.object({ parent: z.string().min(1).max(1000), name: z.string().min(1).max(200) }).parse(req.body);
    return reply.code(201).send({ path: createFolder(b.parent, b.name) });
  });

  // --- Fichiers du serveur (vidéos, images, documents générés par Claude) ---
  api.get('/file/info', async (req) => {
    const q = z.object({ path: z.string().min(1).max(2000) }).parse(req.query);
    return fileInfo(q.path);
  });
  api.get('/file', async (req, reply) => {
    const q = z.object({ path: z.string().min(1).max(2000), dl: z.enum(['0', '1']).optional() }).parse(req.query);
    const f = openFile(q.path, req.headers.range, q.dl === '1');
    reply.code(f.status).headers(f.headers);
    return reply.send(f.stream ?? '');
  });

  // --- Dictée vocale (Whisper local) ---
  api.post('/transcribe', async (req, reply) => {
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || !body.length) throw new RunError(400, 'Audio vide');
    let res: Response;
    try {
      res = await fetch(`${STT_URL}/transcribe`, { method: 'POST', body: new Uint8Array(body), headers: { 'content-type': 'application/octet-stream' }, signal: AbortSignal.timeout(90_000) });
    } catch {
      throw new RunError(503, 'La transcription vocale est indisponible');
    }
    const out = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
    if (!res.ok) throw new RunError(res.status === 422 ? 422 : 502, out.error ?? 'Transcription impossible');
    return reply.send({ text: out.text ?? '' });
  });

  // --- Notifications push ---
  api.get('/push/key', async () => ({ key: publicKey() }));
  api.post('/push/subscribe', async (req, reply) => {
    const sub = z.object({ endpoint: z.string().url(), keys: z.object({ p256dh: z.string(), auth: z.string() }) }).parse(req.body);
    subscribePush(sub);
    return reply.code(204).send();
  });
  api.post('/push/unsubscribe', async (req, reply) => {
    unsubscribePush(z.object({ endpoint: z.string() }).parse(req.body).endpoint);
    return reply.code(204).send();
  });
  api.post<{ Params: { id: string } }>('/runs/:id/stop', async (req, reply) => {
    const run = getRun(req.params.id);
    if (run) stop(run);
    return reply.code(204).send();
  });

  // --- Pilotage du navigateur de Florian via l'extension (voir browser.ts) ---
  api.get('/browser/status', async () => browser.status());
  api.get('/browser/install', async (_req, reply) => reply.type('text/html; charset=utf-8').send(browser.installPage()));
  api.get('/browser/extension.zip', async (_req, reply) => reply.header('content-type', 'application/zip').header('content-disposition', 'attachment; filename="claude-navigateur.zip"').header('cache-control', 'no-store').send(browser.extensionZip()));
  api.get('/browser/poll', async (req) => ({ cmd: await browser.poll(String((req.query as any).v ?? '')) }));
  api.post('/browser/result', async (req) => {
    const b = z.object({ id: z.string(), ok: z.boolean(), data: z.unknown() }).parse(req.body);
    browser.complete(b.id, b.ok, b.data);
    return { ok: true };
  });
  api.post('/browser/cmd', async (req, reply) => {
    const b = z.object({ action: z.string(), params: z.unknown().optional() }).parse(req.body);
    try { return { data: await browser.send(b.action, b.params ?? {}) }; }
    catch (e: any) {
      if (e.code === 'not_connected') return reply.code(503).send({ error: 'not_connected', installUrl: browser.installUrl() });
      return reply.code(502).send({ error: e.message });
    }
  });
}, { prefix: '/api' });

if (existsSync(config.webDist)) {
  await app.register(fastifyStatic, { root: config.webDist });
  app.setNotFoundHandler((req, reply) =>
    req.url.startsWith('/api/') ? reply.code(404).send({ error: 'Not found' }) : reply.sendFile('index.html'),
  );
}
recover();
onRunDone(notifyRunDone);
await app.listen({ port: config.port, host: config.host });
