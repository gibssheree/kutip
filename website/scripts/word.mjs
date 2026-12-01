// Makes public/word.png: the fill of the footer's big "kutip", dithered paper
// in ink. A paper-like tone field (a gently uneven tone, and a fine tooth over
// it) drawn as ink dots on the same blue-noise screen as the banner, in two
// strengths, on nothing (transparent), so the letters read as a dithered print.
// One pixel per dot; the page shows it at 2px a dot, like the banner. It tiles
// seamlessly (the noise wraps, and 256 is a multiple of the 64-cell screen).
//
//   node scripts/word.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const SIZE = 256;
const INK = [31, 30, 29];
const ALPHA = [0, 150, 255]; // no dot, a lighter dot, a full one

// the banner's blue-noise screen (dithercn's, 64 x 64 ranks)
const source = readFileSync(new URL('../src/lib/dither/blue-noise.ts', import.meta.url), 'utf8');
const screen = Buffer.from([...source.matchAll(/"([A-Za-z0-9+/=]+)"/g)].map((m) => m[1]).join(''), 'base64');
if (screen.length !== 64 * 64) throw new Error(`expected 4096 ranks, got ${screen.length}`);
const threshold = (x, y) => (screen[(y % 64) * 64 + (x % 64)] + 0.5) / 256;

// value noise that wraps every SIZE cells: `period` lattice points across
function hash(x, y, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 982451653);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const smooth = (t) => t * t * (3 - 2 * t);
function valueNoise(x, y, period, seed) {
  const step = SIZE / period;
  const gx = x / step;
  const gy = y / step;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const tx = smooth(gx - x0);
  const ty = smooth(gy - y0);
  const at = (i, j) => hash(((i % period) + period) % period, ((j % period) + period) % period, seed);
  const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
  const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
  return top * (1 - ty) + bottom * ty;
}
function fractal(x, y, period, octaves, seed) {
  let sum = 0;
  let weight = 0;
  for (let o = 0; o < octaves; o++) {
    const w = 0.5 ** o;
    sum += valueNoise(x, y, period * 2 ** o, seed + o * 17) * w;
    weight += w;
  }
  return sum / weight;
}

// the tone: 0 is where paper is darkest, 1 lightest
const pixels = Buffer.alloc(SIZE * SIZE); // the level of each dot, 0 to 2
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const mottle = fractal(x, y, 4, 3, 3); // soft clouds, a few to a tile
    const tooth = fractal(x, y, 64, 2, 41); // the fine grain of the sheet
    const tone = 0.5 * mottle + 0.5 * tooth;
    // how much ink here, 0 to 2 (two dot strengths), dithered on the screen:
    // dense, so the letters read, and uneven, so they read as paper
    const ink = Math.min(1.95, Math.max(0, (1.02 - tone) * 2.4));
    pixels[y * SIZE + x] = Math.min(2, Math.floor(ink + threshold(x, y)));
  }
}

// an RGBA PNG, written by hand (no dependencies)
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
const header = Buffer.alloc(13);
header.writeUInt32BE(SIZE, 0);
header.writeUInt32BE(SIZE, 4);
header[8] = 8; // bit depth
header[9] = 6; // RGBA
const rows = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const at = y * (SIZE * 4 + 1) + 1 + x * 4;
    rows[at] = INK[0];
    rows[at + 1] = INK[1];
    rows[at + 2] = INK[2];
    rows[at + 3] = ALPHA[pixels[y * SIZE + x]];
  }
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(rows, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
const out = new URL('../public/word.png', import.meta.url);
writeFileSync(out, png);
const share = [0, 1, 2].map((l) => ((pixels.filter((p) => p === l).length / pixels.length) * 100).toFixed(1));
console.log(`wrote public/word.png (${png.length} bytes): none ${share[0]}%, lighter ${share[1]}%, full ${share[2]}%`);
