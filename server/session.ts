import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

export const COOKIE = 'code_session';
const TTL_MS = 30 * 24 * 3600 * 1000;
const key = createHmac('sha256', config.sessionSecret).update('session-v1').digest();
const mac = (data: string) => createHmac('sha256', key).update(data).digest('base64url');

export function signSession(email: string, now = Date.now()): string {
  const data = Buffer.from(JSON.stringify({ email, exp: now + TTL_MS })).toString('base64url');
  return `${data}.${mac(data)}`;
}

/** Renvoie l'email du cookie, uniquement s'il est valide, non expiré ET égal à l'unique email autorisé. */
export function verifySession(token: string | undefined, now = Date.now()): string | null {
  if (!token) return null;
  const [data, sig] = token.split('.');
  if (!data || !sig) return null;
  const expected = Buffer.from(mac(data));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const { email, exp } = JSON.parse(Buffer.from(data, 'base64url').toString());
    return typeof email === 'string' && email === config.allowedEmail && typeof exp === 'number' && exp > now ? email : null;
  } catch {
    return null;
  }
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  return header?.split(';').map((c) => c.trim().split('=')).find(([k]) => k === name)?.[1];
}

export const cookieHeader = (value: string, maxAgeSec = TTL_MS / 1000) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${config.publicUrl.startsWith('https') ? '; Secure' : ''}`;
