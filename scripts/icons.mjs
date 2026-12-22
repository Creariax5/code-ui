// Génère les icônes de l'app (PNG) depuis un SVG : `node scripts/icons.mjs`
import sharp from 'sharp';

const glyph = (scale) => `<g transform="translate(256 256) scale(${scale}) translate(-256 -256)"><path d="M156 176l104 80-104 80" fill="none" stroke="#fff" stroke-width="44" stroke-linecap="round" stroke-linejoin="round"/><path d="M286 348h104" fill="none" stroke="#fff" stroke-width="44" stroke-linecap="round"/></g>`;
const svg = (scale, rx) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" rx="${rx}" fill="#1a73e8"/>${glyph(scale)}</svg>`);
const out = 'web/public/';

// "any" : plein cadre, coins droits (iOS arrondit lui-même) ; "maskable" : glyphe réduit dans la zone sûre (80 %).
const jobs = [
  ['icon-512.png', svg(1, 0), 512], ['icon-192.png', svg(1, 0), 192], ['apple-touch-icon.png', svg(1, 0), 180],
  ['icon-maskable-512.png', svg(0.68, 0), 512], ['icon-maskable-192.png', svg(0.68, 0), 192],
  ['favicon.png', svg(1, 96), 64], ['logo.png', svg(1, 112), 128],
];
for (const [name, buf, size] of jobs) await sharp(buf).resize(size, size).png().toFile(out + name);
console.log('icônes générées');
