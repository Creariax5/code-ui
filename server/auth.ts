import { randomBytes } from 'node:crypto';
import { config } from './config.js';

export class AuthError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const redirectUri = () => `${config.publicUrl}/api/auth/google/callback`;
const pendingStates = new Map<string, number>();

/** Connexion Google minimale (identité seulement), même flux que le kanban et le CRM. */
export function authUrl(): string {
  const now = Date.now();
  for (const [s, exp] of pendingStates) if (exp < now) pendingStates.delete(s);
  const state = randomBytes(16).toString('hex');
  pendingStates.set(state, now + 10 * 60_000);
  const q = new URLSearchParams({
    client_id: config.googleClientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export interface Profile { email: string; name: string | null; picture: string | null }

/** Échange le code Google. Refuse tout compte autre que l'email autorisé (403). */
export async function signIn(code: string, state: string): Promise<Profile> {
  const exp = pendingStates.get(state);
  pendingStates.delete(state);
  if (!exp || exp < Date.now()) throw new AuthError(400, 'État OAuth invalide ou expiré');
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: config.googleClientId, client_secret: config.googleClientSecret, redirect_uri: redirectUri(), grant_type: 'authorization_code' }),
  });
  if (!tokenRes.ok) throw new AuthError(400, 'Échange du code Google refusé');
  const { access_token } = (await tokenRes.json()) as { access_token: string };
  const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${access_token}` } });
  if (!infoRes.ok) throw new AuthError(400, 'Profil Google illisible');
  const info = (await infoRes.json()) as { email?: string; email_verified?: boolean; name?: string; picture?: string };
  const email = (info.email ?? '').toLowerCase();
  if (!email || info.email_verified !== true) throw new AuthError(403, 'Compte Google sans adresse email vérifiée');
  if (email !== config.allowedEmail) throw new AuthError(403, 'Compte non autorisé');
  return { email, name: info.name ?? null, picture: info.picture ?? null };
}
