import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export interface SessionMeta { favorite?: boolean; archived?: boolean; title?: string; forkOf?: string }
export interface Profile { name: string | null; picture: string | null }

const file = path.join(config.dataDir, 'meta.json');
mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });

export interface PushSub { endpoint: string; keys: { p256dh: string; auth: string } }
let data: { sessions: Record<string, SessionMeta>; profile?: Profile; push?: PushSub[] } = { sessions: {} };
try { data = { sessions: {}, ...JSON.parse(readFileSync(file, 'utf8')) }; } catch { /* premier lancement */ }

function save() {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  renameSync(tmp, file);
}

export const meta = {
  get: (id: string): SessionMeta => data.sessions[id] ?? {},
  patch(id: string, p: SessionMeta) {
    const next = { ...data.sessions[id], ...p };
    if (!next.favorite) delete next.favorite;
    if (!next.archived) delete next.archived;
    if (!next.title) delete next.title;
    if (!next.forkOf) delete next.forkOf;
    if (Object.keys(next).length) data.sessions[id] = next; else delete data.sessions[id];
    save();
    return data.sessions[id] ?? {};
  },
  all: () => data.sessions,
};

export const profile = {
  get: (): Profile => data.profile ?? { name: null, picture: null },
  set(p: Profile) { data.profile = p; save(); },
};

export const pushSubs = {
  list: (): PushSub[] => data.push ?? [],
  add(sub: PushSub) { data.push = [...(data.push ?? []).filter((x) => x.endpoint !== sub.endpoint), sub].slice(-10); save(); },
  remove(endpoint: string) { data.push = (data.push ?? []).filter((x) => x.endpoint !== endpoint); save(); },
};
