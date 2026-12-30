/**
 * npx tsx scripts/many.ts <list.txt> <out folder> [shard/of]: runs the app's own steps and defaults over many pictures.
 * Writes one line of numbers for each picture and a side by side to look at. There is no truth to compare with, so the
 * numbers come from a second, much simpler look for ink: `support` is the share of traced line that lies on something
 * darker or more colourful than the paper around it, `found` the share of clear ink that a traced line covers.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Raster, VectorObject } from '@truestroke/core';
import {
  DEFAULT_EXTRACT,
  DEFAULT_GEOMETRY,
  DEFAULT_TONE,
  EXTRACT_MODES,
  NEUTRAL_TONE,
  artworkRefineDefaults,
  correctTone,
  countNodes,
  detectPaper,
  extractDrawing,
  lookAtArt,
  pixelUnit,
  refineDefaultsFor,
  refineDrawing,
  straightenScan,
} from '@truestroke/core';
import { drawObjects } from './lib/raster-vector';
import { inkByEye } from './lib/ink-by-eye';
import { dots } from './lib/score';

const [list, out, shard = '0/1'] = process.argv.slice(2) as [string, string, string?];
const [me, of] = shard.split('/').map(Number) as [number, number];
mkdirSync(`${out}/pairs`, { recursive: true });
const log = `${out}/results-${me}.jsonl`;
const done = new Set(
  existsSync(log)
    ? readFileSync(log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => (JSON.parse(l) as { file: string }).file)
    : [],
);
const colour = (o: VectorObject) => [1, 3, 5].map((i) => parseInt(o.color.slice(i, i + 2), 16)) as [number, number, number];

async function load(file: string): Promise<Raster> {
  const im = await loadImage(readFileSync(file)),
    k = Math.min(1, Math.sqrt(26e6 / (im.width * im.height))),
    c = createCanvas(Math.round(im.width * k), Math.round(im.height * k)),
    g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(im, 0, 0, c.width, c.height);
  return { width: c.width, height: c.height, data: new Uint8ClampedArray(g.getImageData(0, 0, c.width, c.height).data.buffer) };
}
function pair(a: Raster, b: Raster, file: string) {
  const H = 620,
    canvas = (r: Raster) => {
      const c = createCanvas(r.width, r.height),
        i = c.getContext('2d').createImageData(r.width, r.height);
      i.data.set(r.data);
      c.getContext('2d').putImageData(i, 0, 0);
      return c;
    };
  const w = Math.min(1000, Math.round((a.width * H) / a.height)),
    c = createCanvas(w * 2 + 8, Math.round((w * a.height) / a.width)),
    g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#c33';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(canvas(a), 0, 0, w, c.height);
  g.drawImage(canvas(b), w + 8, 0, w, c.height);
  writeFileSync(file, c.toBuffer('image/jpeg', 82));
}

const files = readFileSync(list, 'utf8').split('\n').filter(Boolean);
for (const [n, file] of files.entries()) {
  if (n % of !== me || done.has(file)) continue;
  const t0 = performance.now();
  try {
    const photo = await load(file);
    let art = lookAtArt(photo);
    const paper = art.flat ? null : detectPaper(photo);
    if (paper) art = lookAtArt(photo, paper.quad);
    const logo = art.flat && art.solid,
      page = straightenScan(photo, { ...DEFAULT_GEOMETRY, quad: paper?.quad ?? null }, 2400),
      scan = correctTone(page, { ...(logo ? NEUTRAL_TONE : DEFAULT_TONE), invert: art.lightOnDark }),
      ex = extractDrawing(scan, logo ? { ...DEFAULT_EXTRACT, mode: 'logo', ...EXTRACT_MODES.logo } : DEFAULT_EXTRACT, undefined, art.lightOnDark),
      objects = refineDrawing(
        ex.objects,
        ex.gaps,
        logo ? artworkRefineDefaults(page.width, page.height) : refineDefaultsFor(page.width, page.height),
        pixelUnit(page.width, page.height),
      ).objects;
    const ms = Math.round(performance.now() - t0),
      drawn = drawObjects(objects, page.width, page.height, undefined, colour),
      seen = inkByEye(page, art.lightOnDark),
      line = dots(objects);
    let on = 0;
    for (const p of line) if (seen.near(p.x, p.y)) on++;
    const covered = seen.covered(drawn);
    appendFileSync(
      log,
      JSON.stringify({
        file,
        size: `${page.width}x${page.height}`,
        paper: !!paper,
        logo,
        light: art.lightOnDark,
        flooded: ex.stats.flooded,
        rules: ex.stats.printedLines,
        strokes: objects.filter((o) => o.kind === 'stroke').length,
        shapes: objects.filter((o) => o.kind === 'shape').length,
        points: countNodes(objects),
        support: line.length ? +(on / line.length).toFixed(3) : null,
        found: covered === null ? null : +covered.toFixed(3),
        ink: +seen.share.toFixed(4),
        ms,
      }) + '\n',
    );
    pair(page, drawn, `${out}/pairs/${basename(file).replace(/\.\w+$/, '')}.jpg`);
  } catch (e) {
    appendFileSync(log, JSON.stringify({ file, error: e instanceof Error ? e.message : String(e) }) + '\n');
  }
}
