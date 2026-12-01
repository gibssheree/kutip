// Draws kutip.dev's share image (public/og.png, 1200 x 630: The School of
// Athens in dots on the banner's blue-noise screen, and the headline) and its
// icons (from public/favicon.svg). Run it when either changes:
//
//   node scripts/og.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const site = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

// the banner's blue-noise screen
const src = readFileSync(`${site}/src/lib/dither/blue-noise.ts`, 'utf8');
const screen = Buffer.from([...src.matchAll(/"([A-Za-z0-9+/=]+)"/g)].map((m) => m[1]).join(''), 'base64');
const threshold = (x, y) => (screen[(y % 64) * 64 + (x % 64)] + 0.5) / 256;

const W = 1200, H = 630, CELL = 2;
const PAPER = [235, 230, 218], INK = [31, 30, 29];

// The School of Athens, in dots: the band of philosophers across the top, fading into the paper
const cols = W / CELL, rows = Math.round(330 / CELL);
const { data } = await sharp(`${site}/src/assets/athens.webp`).resize(cols, rows, { fit: 'cover', position: 'centre' }).greyscale().raw().toBuffer({ resolveWithObject: true });
const px = Buffer.alloc(W * H * 3);
for (let i = 0; i < W * H; i++) PAPER.forEach((c, k) => (px[i * 3 + k] = c));
for (let r = 0; r < rows; r++) {
  const fade = Math.min(1, Math.max(0, (rows - r) / (rows * 0.45))); // dissolves toward its foot
  for (let c = 0; c < cols; c++) {
    let tone = data[r * cols + c] / 255;
    tone = Math.min(1, Math.max(0, (tone - 0.5) * 1.9 + 0.5)); // contrast
    const ink = (1 - tone) * fade * 2; // 0 to 2: none, a half dot, a full dot
    const level = Math.min(2, Math.floor(ink + threshold(c, r)));
    if (level === 0) continue;
    const a = level === 1 ? 0.32 : 1;
    for (let dy = 0; dy < CELL; dy++) for (let dx = 0; dx < CELL; dx++) {
      const i = ((r * CELL + dy) * W + (c * CELL + dx)) * 3;
      INK.forEach((v, k) => (px[i + k] = Math.round(PAPER[k] * (1 - a) + v * a)));
    }
  }
}
const art = await sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
const words = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <text x="80" y="470" font-family="'Iowan Old Style', Georgia, serif" font-size="92" fill="#1f1e1d" letter-spacing="-2.5">Be the source AI quotes.</text>
  <text x="82" y="532" font-family="'Helvetica Neue', Helvetica, Arial, sans-serif" font-size="28" fill="#57534b">llms.txt, sitemap and JSON-LD for your site. Free and open source.</text>
  <text x="1120" y="584" text-anchor="end" font-family="'Iowan Old Style', Georgia, serif" font-size="36" fill="#1f1e1d"><tspan fill="#8b85ff" font-size="44">“</tspan>kutip.dev</text>
</svg>`);
await sharp(art).composite([{ input: words }]).png({ compressionLevel: 9 }).toFile(`${site}/public/og.png`);
console.log('og.png');

// icons from favicon.svg
const svg = readFileSync(`${site}/public/favicon.svg`);
for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512]]) {
  await sharp(svg, { density: 384 }).resize(size, size).png().toFile(`${site}/public/${name}`);
}
// (iOS rounds the corners itself: a square, edge to edge)
const square = Buffer.from(svg.toString().replace(/ rx="\d+"/, ''));
await sharp(square, { density: 384 }).resize(180, 180).flatten({ background: '#8b85ff' }).png().toFile(`${site}/public/apple-touch-icon.png`);
// favicon.ico: a 32px and a 48px PNG in an ICO container
const pngs = await Promise.all([32, 48].map((s) => sharp(svg, { density: 384 }).resize(s, s).png().toBuffer()));
const header = Buffer.alloc(6 + 16 * pngs.length);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
let offset = header.length;
pngs.forEach((png, i) => {
  const size = [32, 48][i];
  const at = 6 + i * 16;
  header[at] = size; header[at + 1] = size; header[at + 2] = 0; header[at + 3] = 0;
  header.writeUInt16LE(1, at + 4); header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(png.length, at + 8); header.writeUInt32LE(offset, at + 12);
  offset += png.length;
});
writeFileSync(`${site}/public/favicon.ico`, Buffer.concat([header, ...pngs]));
console.log('icons');
