/** Coloured pens and light pressure in simulated phone photos, with the app's own default settings. */
import { mkdirSync } from 'node:fs';
import type { Raster } from '@truestroke/core';
import {
  createRaster,
  DEFAULT_EXTRACT,
  DEFAULT_GEOMETRY,
  DEFAULT_TONE,
  correctTone,
  extractDrawing,
  pixelUnit,
  refineDefaultsFor,
  refineDrawing,
  straightenScan,
} from '@truestroke/core';
import { PENS, penDrawing } from './lib/pens';
import { DAYLIGHT, INDOORS, phonePhoto } from './lib/phone';
import { drawObjects } from './lib/raster-vector';
import { writePng } from './lib/png';
import { renderDrawing } from './lib/render';
import { score } from './lib/score';

const [out, only = ''] = process.argv.slice(2);
if (out) mkdirSync(out, { recursive: true });
const size = 1000;
const pct = (v: number) => (v * 100).toFixed(0).padStart(4);
const total = { firm: [0, 0, 0], light: [0, 0, 0], faint: [0, 0, 0] };
console.log('Lines found % / truly there % (strokes). Photos: day = daylight, room = indoor lamp with a shadow');
console.log('pen            firm day          firm room         light day         light room        faint day         faint room');
for (const pen of Object.keys(PENS).filter((p) => p.includes(only))) {
  const cells: string[] = [];
  for (const press of ['firm', 'light', 'faint'] as const)
    for (const [name, look] of [
      ['day', DAYLIGHT],
      ['room', INDOORS],
    ] as const) {
      const r = renderDrawing(penDrawing(pen, press), size),
        photo = await phonePhoto(r.image, look);
      const scan = correctTone(straightenScan(photo, DEFAULT_GEOMETRY, 2400), DEFAULT_TONE);
      const ex = extractDrawing(scan, DEFAULT_EXTRACT),
        s = score(r, ex.objects);
      total[press][0]! += s.recall;
      total[press][1]! += s.precision;
      total[press][2]!++;
      cells.push(`${pct(s.recall)} /${pct(s.precision)} (${String(s.strokes).padStart(3)})`);
      if (out) {
        const done = refineDrawing(ex.objects, ex.gaps, refineDefaultsFor(size, size), pixelUnit(size, size)).objects;
        const sheet = createRaster(size * 3 + 20, size, [128, 128, 128, 255]);
        const lay = (p: Raster, x: number) => {
          for (let y = 0; y < size; y++) sheet.data.set(p.data.subarray(y * size * 4, (y + 1) * size * 4), (y * sheet.width + x) * 4);
        };
        lay(photo, 0);
        lay(scan, size + 10);
        lay(drawObjects(done, size, size), size * 2 + 20);
        writePng(`${out}/${pen}-${press}-${name}.png`, sheet);
      }
    }
  console.log(`${pen.padEnd(12)} ${cells.join('  ')}`);
}
for (const [k, [a, b, n]] of Object.entries(total)) console.log(`mean ${k}: found ${pct(a! / n!)}%, truly there ${pct(b! / n!)}%`);
if (!only) {
  const blank = { ...penDrawing('red', 'firm'), lines: [] };
  for (const [name, look] of [
    ['day', DAYLIGHT],
    ['room', INDOORS],
  ] as const) {
    const scan = correctTone(await phonePhoto(renderDrawing(blank, size).image, look), DEFAULT_TONE);
    console.log(`empty page, ${name}: ${extractDrawing(scan, DEFAULT_EXTRACT).objects.length} strokes invented`);
  }
}
