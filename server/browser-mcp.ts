// Serveur MCP (stdio) : donne à Claude des outils pour piloter le navigateur de Florian via l'extension.
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const base = process.env.CODE_UI_URL ?? 'http://172.22.0.1:8185';
const token = readFileSync(path.join(os.homedir(), '.code-ui/browser-token'), 'utf8').trim();

const tab = { tabId: { type: 'number', description: 'Identifiant d’onglet (voir browser_tabs). Par défaut : onglet actif.' } };
const TOOLS: Record<string, { description: string; properties: Record<string, unknown>; required?: string[] }> = {
  browser_tabs: { description: 'Liste les onglets ouverts du navigateur de l’utilisateur (id, titre, URL).', properties: {} },
  browser_open: { description: 'Ouvre une URL (nouvel onglet par défaut, ou dans tabId si fourni). Attend le chargement.', properties: { url: { type: 'string' }, ...tab }, required: ['url'] },
  browser_read: { description: 'Lit la page : texte visible + liste des éléments interactifs numérotés [ref]. Utilise ces ref pour cliquer ou écrire.', properties: { ...tab, selector: { type: 'string', description: 'Limiter à un sélecteur CSS (optionnel)' } } },
  browser_click: { description: 'Clique sur un élément, par ref (issu de browser_read) ou par sélecteur CSS.', properties: { ...tab, ref: { type: 'number' }, selector: { type: 'string' } } },
  browser_type: { description: 'Écrit du texte dans un champ (ref ou sélecteur). submit=true appuie ensuite sur Entrée.', properties: { ...tab, ref: { type: 'number' }, selector: { type: 'string' }, text: { type: 'string' }, submit: { type: 'boolean' } }, required: ['text'] },
  browser_key: { description: 'Appuie sur une touche (Enter, Escape, Tab, ArrowDown…) dans l’élément actif.', properties: { ...tab, key: { type: 'string' } }, required: ['key'] },
  browser_scroll: { description: 'Fait défiler la page.', properties: { ...tab, direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'] } } },
  browser_screenshot: { description: 'Capture d’écran de la partie visible de l’onglet (l’onglet est mis au premier plan).', properties: { ...tab } },
  browser_close_tab: { description: 'Ferme un onglet.', properties: { tabId: { type: 'number' } }, required: ['tabId'] },
};

const reply = (id: unknown, result: unknown) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
const fail = (id: unknown, code: number, message: string) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], isError });

async function call(name: string, args: unknown) {
  const res = await fetch(`${base}/api/browser/cmd`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-browser-token': token }, body: JSON.stringify({ action: name.replace('browser_', ''), params: args }) });
  const body = (await res.json().catch(() => ({}))) as any;
  if (res.status === 503) return text(`L’extension du navigateur n’est pas installée ou pas connectée. Dis à l’utilisateur de l’installer en 1 minute ici : ${body.installUrl}\n(télécharger, dézipper, chrome://extensions > mode développeur > « Charger l’extension non empaquetée ») puis de redemander.`, true);
  if (!res.ok) return text(`Erreur : ${body.error ?? res.status}`, true);
  const d = body.data;
  if (d && typeof d === 'object' && typeof (d as any).image === 'string') return { content: [{ type: 'image', data: (d as any).image, mimeType: 'image/jpeg' }, ...((d as any).note ? [{ type: 'text', text: (d as any).note }] : [])] };
  return text(typeof d === 'string' ? d : JSON.stringify(d, null, 1));
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  let m: any;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return; // notification
  try {
    if (m.method === 'initialize') return reply(m.id, { protocolVersion: m.params?.protocolVersion ?? '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'browser', version: '1.0.0' } });
    if (m.method === 'tools/list') return reply(m.id, { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: { type: 'object', properties: t.properties, required: t.required ?? [] } })) });
    if (m.method === 'tools/call') {
      if (!TOOLS[m.params?.name]) return fail(m.id, -32602, 'Outil inconnu');
      return reply(m.id, await call(m.params.name, m.params.arguments ?? {}).catch((e) => text(`Erreur : ${e.message}`, true)));
    }
    if (m.method === 'ping') return reply(m.id, {});
    return fail(m.id, -32601, 'Méthode inconnue');
  } catch (e: any) { fail(m.id, -32603, e.message); }
});
