// Makes the pictures in src/assets/art from the paintings in
// src/assets/art/source (made in Figma): each becomes a print for the paper.
// The cream the painting was made on turns transparent (colour to alpha, so
// the colours are exact over white, and the page's paper shows through where
// the paint is thin), and the colour gets a slight lift. The page lays them on
// the paper with multiply, so the grain runs through the paint like ink.
//
//   node scripts/art.mjs
import { readdirSync } from 'node:fs';
import sharp from 'sharp';

const from = new URL('../src/assets/art/source/', import.meta.url);
const to = new URL('../src/assets/art/', import.meta.url);

// the cream of the background: the median of the light pixels on the border
function backgroundOf(data, width, height) {
  const channels = [[], [], []];
  const take = (x, y) => {
    const i = (y * width + x) * 3;
    if (data[i] + data[i + 1] + data[i + 2] < 600) return;
    for (let c = 0; c < 3; c += 1) channels[c].push(data[i + c]);
  };
  for (let x = 0; x < width; x += 1) (take(x, 0), take(x, height - 1));
  for (let y = 0; y < height; y += 1) (take(0, y), take(width - 1, y));
  return channels.map((values) => values.sort((a, b) => a - b)[values.length >> 1]);
}

for (const name of readdirSync(from).filter((f) => f.endsWith('.webp'))) {
  const input = new URL(name, from);
  const { data, info } = await sharp(input.pathname).modulate({ saturation: 1.12 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const bg = backgroundOf(data, width, height);
  const out = Buffer.alloc(width * height * 4);
  for (let p = 0; p < width * height; p += 1) {
    // the background becomes white, a hair above it too, so it's clean
    const rgb = [0, 1, 2].map((c) => Math.min(1, data[p * 3 + c] / (bg[c] * 0.985)));
    // colour to alpha against white: the least alpha that keeps every channel
    const alpha = Math.max(...rgb.map((v) => 1 - v));
    for (let c = 0; c < 3; c += 1) {
      const colour = alpha > 0 ? 1 - (1 - rgb[c]) / alpha : 1;
      out[p * 4 + c] = Math.round(colour * 255);
    }
    out[p * 4 + 3] = Math.round(alpha * 255);
  }
  await sharp(out, { raw: { width, height, channels: 4 } })
    .webp({ quality: 86, alphaQuality: 90, effort: 6 })
    .toFile(new URL(name, to).pathname);
  console.log(`${name}: background rgb(${bg.join(', ')})`);
}
