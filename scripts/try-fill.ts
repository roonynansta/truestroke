/** npx tsx scripts/try-fill.ts <photo> <out.png> [gap]: scans a photo and gives every closed area another texture, to see where colour runs out. */
import { readFileSync } from 'node:fs';
import { Path2D, createCanvas, loadImage } from '@napi-rs/canvas';
import type { Raster } from '@truestroke/core';
import {
  DEFAULT_EXTRACT,
  DEFAULT_GEOMETRY,
  DEFAULT_TONE,
  EXTRACT_MODES,
  MATERIALS,
  correctTone,
  defaultLight,
  detectPaper,
  extractDrawing,
  fillStyle,
  findRegions,
  lineEnds,
  lookAtArt,
  paintFill,
  pathData,
  pixelUnit,
  refineDefaultsFor,
  refineDrawing,
  regionObject,
  straightenScan,
} from '@truestroke/core';
import { writePng } from './lib/png';
import { drawObjects } from './lib/raster-vector';

const [file, out, wide] = process.argv.slice(2) as [string, string, string?];
const im = await loadImage(readFileSync(file)),
  c = createCanvas(im.width, im.height),
  g = c.getContext('2d');
g.drawImage(im, 0, 0);
const photo: Raster = { width: im.width, height: im.height, data: new Uint8ClampedArray(g.getImageData(0, 0, im.width, im.height).data.buffer) },
  art = lookAtArt(photo),
  page = straightenScan(photo, { ...DEFAULT_GEOMETRY, quad: art.flat ? null : (detectPaper(photo)?.quad ?? null) }, 1500),
  { width: w, height: h } = page,
  unit = pixelUnit(w, h),
  ex = extractDrawing(
    correctTone(page, { ...DEFAULT_TONE, invert: art.lightOnDark }),
    { ...DEFAULT_EXTRACT, ...(art.flat ? { mode: 'logo' as const, ...EXTRACT_MODES.logo } : {}) },
    undefined,
    art.lightOnDark,
  ),
  lines = refineDrawing(ex.objects, ex.gaps, refineDefaultsFor(w, h), unit).objects,
  black = drawObjects(lines, w, h, undefined, () => [0, 0, 0]),
  regions = findRegions(
    Uint8Array.from({ length: w * h }, (_, i) => 255 - black.data[i * 4]!),
    w,
    h,
    lineEnds(lines, 1),
    wide ? Number(wide) : 24 * unit,
  );
const sheet = createCanvas(w, h),
  s = sheet.getContext('2d');
s.fillStyle = '#fff';
s.fillRect(0, 0, w, h);
let n = 0;
for (let id = 1; id < regions.size.length; id++) {
  if (regions.open.has(id) || regions.size[id]! < 60) continue;
  const { color, ...fill } = fillStyle(MATERIALS[(n++ * 7) % MATERIALS.length]!.id),
    o = regionObject(regions, id, 1, { color, fill }),
    p = o && paintFill(o, defaultLight(w, h), page, 1);
  if (!o || !p) continue;
  const q = createCanvas(p.raster.width, p.raster.height),
    e = q.getContext('2d'),
    d = e.createImageData(q.width, q.height);
  d.data.set(p.raster.data);
  e.putImageData(d, 0, 0);
  s.save();
  s.clip(new Path2D(o.paths.map(pathData).join('')), 'evenodd');
  s.drawImage(q, p.box.x, p.box.y, p.box.width, p.box.height);
  s.restore();
}
console.log(`${file}: ${w} x ${h}, ${lines.length} lines, ${n} areas`);
const base: Raster = { width: w, height: h, data: new Uint8ClampedArray(s.getImageData(0, 0, w, h).data.buffer) };
writePng(
  out,
  drawObjects(lines, w, h, base, (o) => [1, 3, 5].map((i) => parseInt(o.color.slice(i, i + 2), 16)) as [number, number, number]),
);
