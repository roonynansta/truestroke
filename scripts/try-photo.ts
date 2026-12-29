/** npx tsx scripts/try-photo.ts <photo> <out folder> [settings as JSON]: the app's own steps and defaults, on any photo. */
import { mkdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Raster, VectorObject } from '@truestroke/core';
import {
  DEFAULT_EXTRACT,
  DEFAULT_GEOMETRY,
  DEFAULT_TONE,
  correctTone,
  detectPaper,
  extractDrawing,
  pixelUnit,
  refineDefaultsFor,
  refineDrawing,
  straightenScan,
} from '@truestroke/core';
import { writePng } from './lib/png';
import { drawObjects } from './lib/raster-vector';

const PAL: [number, number, number][] = [
  [214, 60, 60],
  [40, 120, 210],
  [30, 150, 90],
  [200, 120, 20],
  [140, 70, 190],
  [20, 150, 160],
];
const ownColour = (o: VectorObject) => [1, 3, 5].map((i) => parseInt(o.color.slice(i, i + 2), 16)) as [number, number, number];
const [file, out, json = '{}'] = process.argv.slice(2) as [string, string, string?];
const over = JSON.parse(json) as { tone?: object; extract?: object; refine?: object; whole?: boolean };
mkdirSync(out, { recursive: true });
const im = await loadImage(readFileSync(file)),
  c = createCanvas(im.width, im.height),
  g = c.getContext('2d');
g.drawImage(im, 0, 0);
const photo: Raster = { width: im.width, height: im.height, data: new Uint8ClampedArray(g.getImageData(0, 0, im.width, im.height).data.buffer) };
const name = basename(file).replace(/\.\w+$/, ''),
  save = (s: string, r: Raster) => writePng(`${out}/${name}-${s}.png`, r);
const paper = over.whole ? null : detectPaper(photo);
let t = performance.now();
const lap = (s: string) => {
  console.log(`${s}: ${(performance.now() - t).toFixed(0)} ms`);
  t = performance.now();
};
console.log(
  `${name}: ${photo.width}x${photo.height}, page ${paper ? JSON.stringify(paper.quad.map((p) => [Math.round(p.x), Math.round(p.y)])) : 'not found, whole photo'}`,
);
const page = straightenScan(photo, { ...DEFAULT_GEOMETRY, quad: paper?.quad ?? null }, 2400),
  scan = correctTone(page, { ...DEFAULT_TONE, ...over.tone });
lap('scan');
const ex = extractDrawing(scan, { ...DEFAULT_EXTRACT, ...over.extract });
lap('lines');
const done = refineDrawing(ex.objects, ex.gaps, { ...refineDefaultsFor(page.width, page.height), ...over.refine }, pixelUnit(page.width, page.height)).objects;
lap('refine');
console.log(ex.stats);
save('1-page', page);
save('2-scan', scan);
save(
  '3-lines',
  drawObjects(ex.objects, page.width, page.height, undefined, (_, i) => PAL[i % PAL.length]!),
);
save('4-refined', drawObjects(done, page.width, page.height, undefined, ownColour));
