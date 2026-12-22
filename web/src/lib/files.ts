import type { Attachment } from './api';

const MAX_BYTES = 18 * 1024 * 1024;

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('Lecture du fichier impossible'));
    r.readAsDataURL(blob);
  });

/** Les photos de téléphone font 5 à 10 Mo : on les réduit à 2048 px max avant l'envoi. */
async function shrinkImage(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size < 1.5 * 1024 * 1024) return file;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image illisible'))), 'image/jpeg', 0.86));
}

export interface Pending extends Attachment { preview?: string }

export async function prepareFile(file: File): Promise<Pending> {
  const isImage = file.type.startsWith('image/');
  const blob = isImage && file.type !== 'image/gif' ? await shrinkImage(file) : file;
  if (blob.size > MAX_BYTES) throw new Error(`${file.name || 'Fichier'} dépasse 18 Mo`);
  const mime = isImage ? (blob.type || 'image/jpeg') : (file.type || 'application/octet-stream');
  const data = await toBase64(blob);
  const name = file.name && file.name !== 'image.png' ? file.name : `capture-${Date.now()}.${mime.split('/')[1] || 'png'}`;
  return { name, mime, data, preview: isImage ? `data:${mime};base64,${data}` : undefined };
}

export function relTime(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'à l’instant';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} j`;
  return new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}
