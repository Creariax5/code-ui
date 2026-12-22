import { createReadStream, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { RunError } from './runs.js';

export interface FileInfo { path: string; name: string; size: number; mime: string; kind: 'video' | 'audio' | 'image' | 'page' | 'other' }

const MIME: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', gif: 'image/gif',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml',
  pdf: 'application/pdf', zip: 'application/zip', csv: 'text/csv', json: 'application/json', txt: 'text/plain', md: 'text/markdown',
  html: 'text/html', htm: 'text/html', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', gz: 'application/gzip', tar: 'application/x-tar', '7z': 'application/x-7z-compressed',
};
/** Types affichables directement. Le HTML l'est aussi, mais enfermé dans un bac à sable (voir openFile) ; le SVG reste téléchargé. */
const INLINE_OK = /^(video|audio)\/|^image\/(png|jpeg|gif|webp)$|^application\/pdf$|^text\/html$/;

/** Secrets et clés : jamais servis, même à Florian (une URL piégée ne doit pas pouvoir les exfiltrer). */
const DENY = [/(^|\/)\.env(\.|$)/, /(^|\/)\.ssh(\/|$)/, /(^|\/)\.gnupg(\/|$)/, /\/\.code-ui\/(?!stt\/|templates\/)/, /\/\.claude\/\.credentials/, /\/\.config\/gh\//, /\.(pem|key)$/, /(^|\/)id_(rsa|ed25519|ecdsa)/];

function resolveFile(p: string): { real: string; size: number } {
  if (!path.isAbsolute(p)) throw new RunError(400, 'Chemin absolu requis');
  let real: string;
  try { real = realpathSync(p); } catch { throw new RunError(404, 'Fichier introuvable'); }
  if (DENY.some((r) => r.test(real) || r.test(path.resolve(p)))) throw new RunError(403, 'Fichier protégé');
  const st = statSync(real);
  if (!st.isFile()) throw new RunError(404, 'Ce n’est pas un fichier');
  return { real, size: st.size };
}

const ext = (p: string) => path.extname(p).slice(1).toLowerCase();

export function fileInfo(p: string): FileInfo {
  const { real, size } = resolveFile(p);
  const mime = MIME[ext(real)] ?? 'application/octet-stream';
  const kind = mime === 'text/html' ? 'page' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : /^image\/(png|jpeg|gif|webp)$/.test(mime) ? 'image' : 'other';
  return { path: real, name: path.basename(real), size, mime, kind };
}

/** Flux d'un fichier avec gestion de Range (indispensable pour lire/avancer une vidéo, surtout sur iPhone). */
export function openFile(p: string, range: string | undefined, download: boolean) {
  const info = fileInfo(p);
  const headers: Record<string, string | number> = {
    'content-type': info.mime,
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, max-age=0',
    'content-disposition': `${download || !INLINE_OK.test(info.mime) ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(info.name)}`,
  };
  // Une page HTML tourne dans une origine opaque : ses scripts fonctionnent mais n'ont accès ni au cookie ni à l'API de l'app.
  if (info.mime === 'text/html') headers['content-security-policy'] = 'sandbox allow-scripts allow-popups allow-downloads';
  let start = 0;
  let end = info.size - 1;
  let status = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? '');
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
    else { start = Math.max(0, info.size - Number(m[2])); }
    if (start > end || start >= info.size) throw Object.assign(new RunError(416, 'Plage invalide'), { size: info.size });
    status = 206;
    headers['content-range'] = `bytes ${start}-${end}/${info.size}`;
  }
  headers['content-length'] = info.size === 0 ? 0 : end - start + 1;
  return { status, headers, stream: info.size === 0 ? undefined : createReadStream(info.path, { start, end }) };
}
