/** npx tsx scripts/try-artwork.ts <picture> <out folder>: traces a logo or flat artwork and measures how closely it covers the original. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Raster } from '@truestroke/core';
import { artworkRefineDefaults, countNodes, DEFAULT_EXTRACT, EXTRACT_MODES, extractDrawing, lookAtArt, pixelUnit, refineDrawing } from '@truestroke/core';
import { overlap, paint } from './lib/overlap';

const [file, out] = process.argv.slice(2) as [string, string];
mkdirSync(out, { recursive: true });
const im = await loadImage(readFileSync(file)),
  g = createCanvas(im.width, im.height).getContext('2d');
g.fillStyle = '#fff';
g.fillRect(0, 0, im.width, im.height);
g.drawImage(im, 0, 0);
const src: Raster = { width: im.width, height: im.height, data: new Uint8ClampedArray(g.getImageData(0, 0, im.width, im.height).data.buffer) };
const look = lookAtArt(src),
  t = performance.now(),
  art = extractDrawing(src, { ...DEFAULT_EXTRACT, mode: 'logo', ...EXTRACT_MODES.logo });
console.log(basename(file), look, `${(performance.now() - t).toFixed(0)} ms`, art.stats.inks);
const fine = refineDrawing(art.objects, [], artworkRefineDefaults(im.width, im.height), pixelUnit(im.width, im.height)).objects;
for (const [name, objects] of [
  ['traced', art.objects],
  ['refined', fine],
] as const) {
  const c = paint(objects, im.width, im.height, look.ground, 1);
  console.log(name, `${objects.length} shapes, ${countNodes(objects)} points,`, overlap(src, c.raster, look.ground));
  writeFileSync(`${out}/${name}.png`, paint(objects, im.width, im.height, look.ground, 2).png);
}
