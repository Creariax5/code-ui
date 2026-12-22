import { config as loadEnv } from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv({ path: path.join(root, '.env') });

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Variable d'environnement manquante : ${name}`);
  return v;
}

const port = Number(process.env.PORT ?? 8185);
export const config = {
  root,
  port,
  host: process.env.HOST ?? '127.0.0.1',
  publicUrl: process.env.PUBLIC_URL ?? `http://localhost:${port}`,
  allowedEmail: required('ALLOWED_EMAIL').toLowerCase(),
  googleClientId: required('GOOGLE_CLIENT_ID'),
  googleClientSecret: required('GOOGLE_CLIENT_SECRET'),
  sessionSecret: required('SESSION_SECRET'),
  permissionMode: process.env.CLAUDE_PERMISSION_MODE ?? 'bypassPermissions',
  claudeBin: process.env.CLAUDE_BIN ?? path.join(os.homedir(), '.local/bin/claude'),
  projectsDir: path.join(os.homedir(), '.claude/projects'),
  dataDir: path.join(os.homedir(), '.code-ui'),
  homeDir: os.homedir(),
  webDist: path.join(root, 'web/dist'),
};
