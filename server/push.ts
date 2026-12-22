import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import webpush from 'web-push';
import { config } from './config.js';
import type { Run } from './runs.js';
import { sessionInfo } from './sessions.js';
import { pushSubs, type PushSub } from './store.js';

const file = path.join(config.dataDir, 'vapid.json');
if (!existsSync(file)) writeFileSync(file, JSON.stringify(webpush.generateVAPIDKeys()), { mode: 0o600 });
const vapid: { publicKey: string; privateKey: string } = JSON.parse(readFileSync(file, 'utf8'));
webpush.setVapidDetails(config.publicUrl.startsWith('https:') ? config.publicUrl : 'https://code.claudeforge.app', vapid.publicKey, vapid.privateKey);

export const publicKey = () => vapid.publicKey;
export const subscribePush = (s: PushSub) => pushSubs.add(s);
export const unsubscribePush = (endpoint: string) => pushSubs.remove(endpoint);

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Fin d'un tour : prévient le téléphone (la notification s'ouvre sur la conversation). */
export function notifyRunDone(run: Run) {
  const subs = pushSubs.list();
  if (!subs.length) return;
  const events = run.events as any[];
  const result = events.find((e) => e.type === 'result');
  const error = events.find((e) => e.type === 'error');
  const failed = !!error || result?.is_error;
  const text = typeof result?.result === 'string' ? result.result.replace(/\s+/g, ' ').trim() : '';
  const payload = JSON.stringify({
    title: sessionInfo(run.sessionId)?.title ?? 'Claude Code',
    body: failed ? clip(`Erreur : ${error?.message ?? text ?? 'le tour a échoué'}`, 140) : clip(text || 'Claude a terminé.', 140),
    tag: run.sessionId,
    url: `/#/c/${run.sessionId}`,
  });
  for (const sub of subs) {
    webpush.sendNotification(sub, payload, { TTL: 3600 }).catch((e) => {
      if (e?.statusCode === 404 || e?.statusCode === 410) pushSubs.remove(sub.endpoint);
    });
  }
}
