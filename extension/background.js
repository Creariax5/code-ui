importScripts('config.js');
const VERSION = chrome.runtime.getManifest().version;
// Sites où Claude n'a jamais le droit d'agir (banque, paiement, mots de passe, comptes Google).
const BLOCKED = /(^|\.)(paypal\.com|stripe\.com|accounts\.google\.com|myaccount\.google\.com|lastpass\.com|bitwarden\.com|1password\.com|boursorama\.com|credit-agricole\.fr|bnpparibas\.net|labanquepostale\.fr|societegenerale\.fr|revolut\.com|binance\.com|coinbase\.com)$/;
let running = false;

const state = async () => (await chrome.storage.local.get({ enabled: true })).enabled;

async function loop() {
  if (running) return;
  running = true;
  let fails = 0;
  while (true) {
    try {
      if (!(await state())) { await chrome.action.setBadgeText({ text: 'off' }); await sleep(3000); continue; }
      const r = await fetch(`${CC.server}/api/browser/poll?v=${VERSION}`, { headers: { 'x-browser-token': CC.token }, cache: 'no-store' });
      if (r.status === 401) { await chrome.action.setBadgeText({ text: '!' }); await sleep(15000); continue; }
      if (!r.ok) throw new Error(String(r.status));
      fails = 0;
      await chrome.action.setBadgeText({ text: '' });
      await chrome.action.setBadgeBackgroundColor({ color: '#2e7d32' });
      const { cmd } = await r.json();
      if (cmd) handle(cmd);
    } catch {
      fails++;
      await chrome.action.setBadgeText({ text: '…' });
      await sleep(Math.min(2000 * fails, 20000));
    }
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function reply(id, ok, data) {
  await fetch(`${CC.server}/api/browser/result`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-browser-token': CC.token }, body: JSON.stringify({ id, ok, data }) }).catch(() => {});
}
async function handle({ id, action, params }) {
  try { reply(id, true, await run(action, params || {})); }
  catch (e) { reply(id, false, String(e && e.message || e)); }
}

async function target(p) {
  const tab = p.tabId ? await chrome.tabs.get(p.tabId) : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!tab) throw new Error('Aucun onglet');
  const host = (() => { try { return new URL(tab.url || '').hostname; } catch { return ''; } })();
  if (BLOCKED.test(host)) throw new Error(`Site protégé (${host}) : Claude n’a pas le droit d’y agir.`);
  if (!/^https?:/.test(tab.url || '')) throw new Error('Cet onglet n’est pas une page web (page du navigateur).');
  return tab;
}
const waitLoaded = (tabId) => new Promise((resolve) => {
  const t = setTimeout(done, 20000);
  function done() { clearTimeout(t); chrome.tabs.onUpdated.removeListener(on); resolve(); }
  function on(id, info) { if (id === tabId && info.status === 'complete') done(); }
  chrome.tabs.onUpdated.addListener(on);
  chrome.tabs.get(tabId).then((x) => { if (x.status === 'complete') setTimeout(done, 300); });
});
const inPage = async (tabId, func, args) => {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  if (!r) throw new Error('Pas de réponse de la page');
  if (r.result && r.result.error) throw new Error(r.result.error);
  return r.result;
};

async function run(action, p) {
  if (action === 'tabs') {
    const tabs = await chrome.tabs.query({});
    return tabs.map((t) => ({ tabId: t.id, active: t.active, title: t.title, url: t.url }));
  }
  if (action === 'open') {
    if (!/^https?:\/\//.test(p.url)) throw new Error('URL http(s) requise');
    const host = new URL(p.url).hostname;
    if (BLOCKED.test(host)) throw new Error(`Site protégé (${host}) : Claude n’a pas le droit d’y aller.`);
    const tab = p.tabId ? await chrome.tabs.update(p.tabId, { url: p.url }) : await chrome.tabs.create({ url: p.url, active: true });
    await waitLoaded(tab.id);
    const t = await chrome.tabs.get(tab.id);
    return { tabId: t.id, title: t.title, url: t.url };
  }
  if (action === 'close_tab') { await chrome.tabs.remove(p.tabId); return 'Onglet fermé'; }
  const tab = await target(p);
  if (action === 'screenshot') {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    await sleep(250);
    const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 70 });
    return { image: url.split(',')[1], note: `${tab.title} — ${tab.url}` };
  }
  if (action === 'read') return inPage(tab.id, pageRead, [p.selector || null]);
  if (action === 'click') { const r = await inPage(tab.id, pageClick, [p.ref ?? null, p.selector || null]); await sleep(600); return r; }
  if (action === 'type') return inPage(tab.id, pageType, [p.ref ?? null, p.selector || null, p.text, !!p.submit]);
  if (action === 'key') return inPage(tab.id, pageKey, [p.key]);
  if (action === 'scroll') return inPage(tab.id, pageScroll, [p.direction || 'down']);
  throw new Error(`Action inconnue : ${action}`);
}

// ---------- Fonctions exécutées DANS la page (autonomes, pas de closure) ----------
function pageRead(selector) {
  const root = selector ? document.querySelector(selector) : document.body;
  if (!root) return { error: 'Sélecteur introuvable' };
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  document.querySelectorAll('[data-cc-ref]').forEach((e) => e.removeAttribute('data-cc-ref'));
  const items = []; let n = 0;
  root.querySelectorAll('a[href],button,input,textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[contenteditable=true],[onclick]').forEach((el) => {
    if (!vis(el) || items.length >= 150) return;
    n++; el.setAttribute('data-cc-ref', String(n));
    const label = (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.title || el.alt || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const kind = el.tagName.toLowerCase() + (el.type && el.tagName === 'INPUT' ? `:${el.type}` : '');
    const href = el.tagName === 'A' ? ` -> ${el.href.slice(0, 120)}` : '';
    items.push(`[${n}] ${kind} "${label}"${href}`);
  });
  const txt = (root.innerText || '').replace(/\n{3,}/g, '\n\n').slice(0, 12000);
  return `URL: ${location.href}\nTitre: ${document.title}\n\n--- Texte ---\n${txt}\n\n--- Éléments interactifs ---\n${items.join('\n')}`;
}
function pageFind(ref, selector) {
  const el = ref != null ? document.querySelector(`[data-cc-ref="${ref}"]`) : selector ? document.querySelector(selector) : document.activeElement;
  return el;
}
function pageClick(ref, selector) {
  const el = ref != null ? document.querySelector(`[data-cc-ref="${ref}"]`) : selector ? document.querySelector(selector) : null;
  if (!el) return { error: 'Élément introuvable (refais browser_read pour obtenir des ref à jour)' };
  el.scrollIntoView({ block: 'center' });
  el.focus && el.focus();
  el.click();
  return `Cliqué : ${(el.innerText || el.value || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 60)}`;
}
function pageType(ref, selector, text, submit) {
  const el = ref != null ? document.querySelector(`[data-cc-ref="${ref}"]`) : selector ? document.querySelector(selector) : document.activeElement;
  if (!el) return { error: 'Champ introuvable (refais browser_read pour obtenir des ref à jour)' };
  el.scrollIntoView({ block: 'center' }); el.focus();
  if (el.isContentEditable) { document.execCommand('selectAll'); document.execCommand('insertText', false, text); }
  else {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  if (submit) {
    for (const t of ['keydown', 'keypress', 'keyup']) el.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    if (el.form) el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
  }
  return 'Texte saisi' + (submit ? ' et validé' : '');
}
function pageKey(key) {
  const el = document.activeElement || document.body;
  const codes = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Backspace: 8, ' ': 32 };
  for (const t of ['keydown', 'keypress', 'keyup']) el.dispatchEvent(new KeyboardEvent(t, { key, code: key, keyCode: codes[key] || 0, which: codes[key] || 0, bubbles: true }));
  if (key === 'Enter' && el.form) el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
  return `Touche ${key}`;
}
function pageScroll(dir) {
  const h = window.innerHeight * 0.8;
  if (dir === 'top') window.scrollTo(0, 0); else if (dir === 'bottom') window.scrollTo(0, document.body.scrollHeight);
  else window.scrollBy(0, dir === 'up' ? -h : h);
  return `Position ${Math.round(window.scrollY)} / ${document.documentElement.scrollHeight}`;
}

chrome.runtime.onInstalled.addListener(loop);
chrome.runtime.onStartup.addListener(loop);
chrome.alarms.create('keep', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(loop);
loop();
