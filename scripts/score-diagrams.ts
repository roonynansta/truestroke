/**
 * npx tsx scripts/score-diagrams.ts <truth.json> <out.jsonl> [shard/of] [every]: scores hand-drawn diagrams that people have marked by hand.
 *
 * The hdBPMN photos (dwslab/hdBPMN, CC BY 4.0) come with every arrow, box and word marked. `arrows` and `boxes` are the
 * shares of those lines with a traced stroke beside them, `words` the share of words that were traced at all, and
 * `extra` the share of traced line that belongs to nothing anyone marked: grid lines, shadows, page edges.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Point, Raster } from '@truestroke/core';
import {
  DEFAULT_EXTRACT,
  DEFAULT_GEOMETRY,
  DEFAULT_TONE,
  correctTone,
  detectPaper,
  extractDrawing,
  flatOf,
  fullQuad,
  homography,
  lookAtArt,
  pixelUnit,
  project,
  refineDefaultsFor,
  refineDrawing,
  straightenScan,
} from '@truestroke/core';
import { drawObjects } from './lib/raster-vector';

interface Truth {
  w: number;
  h: number;
  edges: [number, number][][];
  nodes: [string, number, number, number, number][];
  words: [number, number, number, number][];
}
const [file, out, shard = '0/1', every = '1'] = process.argv.slice(2) as [string, string, string?, string?];
const [me, of] = shard.split('/').map(Number) as [number, number];
const all = Object.entries(JSON.parse(readFileSync(file, 'utf8')) as Record<string, Truth>).filter((_, i) => i % Number(every) === 0);

for (const [i, [f, t]] of all.entries()) {
  if (i % of !== me) continue;
  const im = await loadImage(readFileSync(f)),
    k = Math.min(1, Math.sqrt(26e6 / (im.width * im.height))),
    c = createCanvas(Math.round(im.width * k), Math.round(im.height * k)),
    g = c.getContext('2d');
  g.drawImage(im, 0, 0, c.width, c.height);
  const photo: Raster = { width: c.width, height: c.height, data: new Uint8ClampedArray(g.getImageData(0, 0, c.width, c.height).data.buffer) };
  let look = lookAtArt(photo);
  const paper = look.flat ? null : detectPaper(photo);
  if (paper) look = lookAtArt(photo, paper.quad);
  const quad = paper?.quad ?? fullQuad(photo.width, photo.height),
    page = straightenScan(photo, { ...DEFAULT_GEOMETRY, quad: paper?.quad ?? null }, 2400),
    { width: w, height: h } = page,
    ex = extractDrawing(correctTone(page, { ...DEFAULT_TONE, invert: look.lightOnDark }), DEFAULT_EXTRACT, undefined, look.lightOnDark),
    lines = refineDrawing(ex.objects, ex.gaps, refineDefaultsFor(w, h), pixelUnit(w, h)).objects;
  const m = homography(quad, fullQuad(w, h)),
    s = photo.width / t.w,
    to = (x: number, y: number) => project(m, { x: x * s, y: y * s }),
    // Marks were set on a picture 1200 wide.
    u = (w / 1200) * (photo.width / (Math.max(quad[1].x, quad[2].x) - Math.min(quad[0].x, quad[3].x)));
  const G = 8,
    gw = Math.ceil(w / G),
    gh = Math.ceil(h / G),
    traced: Point[][] = Array.from({ length: gw * gh }, () => []),
    dots: { p: Point; l: number }[] = [];
  for (const o of lines)
    for (const p of o.paths) {
      const q = flatOf(p),
        n = q.length / 3;
      for (let a = 0; a + 1 < n + (p.closed || o.kind === 'shape' ? 1 : 0); a++) {
        const b = (a + 1) % n,
          l = Math.hypot(q[b * 3]! - q[a * 3]!, q[b * 3 + 1]! - q[a * 3 + 1]!),
          z = Math.max(1, Math.ceil(l / 3));
        for (let e = 0; e < z; e++) {
          const pt = { x: q[a * 3]! + ((q[b * 3]! - q[a * 3]!) * e) / z, y: q[a * 3 + 1]! + ((q[b * 3 + 1]! - q[a * 3 + 1]!) * e) / z },
            cell = Math.floor(pt.y / G) * gw + Math.floor(pt.x / G);
          if (pt.x < 0 || pt.y < 0 || pt.x >= w || pt.y >= h) continue;
          traced[cell]!.push(pt);
          dots.push({ p: pt, l: l / z });
        }
      }
    }
  const near = (p: Point, r: number) => {
    const x = Math.floor(p.x / G),
      y = Math.floor(p.y / G),
      z = Math.ceil(r / G);
    for (let b = Math.max(0, y - z); b <= Math.min(gh - 1, y + z); b++)
      for (let a = Math.max(0, x - z); a <= Math.min(gw - 1, x + z); a++)
        for (const q of traced[b * gw + a]!) if (Math.hypot(q.x - p.x, q.y - p.y) <= r) return true;
    return false;
  };
  const known = new Uint8Array(gw * gh);
  const mark = (p: Point, r: number) => {
    const z = Math.ceil(r / G),
      x = Math.floor(p.x / G),
      y = Math.floor(p.y / G);
    for (let b = Math.max(0, y - z); b <= Math.min(gh - 1, y + z); b++)
      for (let a = Math.max(0, x - z); a <= Math.min(gw - 1, x + z); a++) known[b * gw + a] = 1;
  };
  const along = (pts: Point[], r: number, wide: number) => {
    let hit = 0,
      n = 0;
    for (let a = 0; a + 1 < pts.length; a++) {
      const l = Math.hypot(pts[a + 1]!.x - pts[a]!.x, pts[a + 1]!.y - pts[a]!.y),
        z = Math.max(1, Math.round(l / (4 * u)));
      for (let e = 0; e < z; e++) {
        const p = { x: pts[a]!.x + ((pts[a + 1]!.x - pts[a]!.x) * e) / z, y: pts[a]!.y + ((pts[a + 1]!.y - pts[a]!.y) * e) / z };
        mark(p, wide);
        if (p.x < 0 || p.y < 0 || p.x >= w || p.y >= h) continue;
        n++;
        if (near(p, r)) hit++;
      }
    }
    return [hit, n] as const;
  };
  const sum = { arrows: [0, 0], boxes: [0, 0], words: [0, 0] };
  for (const e of t.edges) {
    const [a, b] = along(
      e.map(([x, y]) => to(x, y)),
      7 * u,
      16 * u,
    );
    sum.arrows[0]! += a;
    sum.arrows[1]! += b;
  }
  for (const [kind, x, y, a, b] of t.nodes) {
    const ring = [to(x, y), to(x + a, y), to(x + a, y + b), to(x, y + b), to(x, y)],
      [p, q] = along(ring, 9 * u, 14 * u);
    for (let fy = 0; fy <= 1; fy += 0.1) for (let fx = 0; fx <= 1; fx += 0.1) mark(to(x + a * fx, y + b * fy), Math.max(12 * u, (a * s) / 16));
    if (!/task|subProcess/i.test(kind ?? '')) continue;
    sum.boxes[0]! += p;
    sum.boxes[1]! += q;
  }
  for (const [x, y, x2, y2] of t.words) {
    const cx = to((x + x2) / 2, (y + y2) / 2);
    for (let fy = 0; fy <= 1; fy += 0.25) for (let fx = 0; fx <= 1; fx += 0.1) mark(to(x + (x2 - x) * fx, y + (y2 - y) * fy), 10 * u);
    if (cx.x < 0 || cx.y < 0 || cx.x >= w || cx.y >= h) continue;
    // A word counts when strokes run through most of its width.
    let hit = 0;
    for (let e = 0; e < 8; e++)
      if ([0.3, 0.5, 0.7].some((fy) => near(to(x + ((x2 - x) * (e + 0.5)) / 8, y + (y2 - y) * fy), Math.max(3 * u, ((y2 - y) * s) / 5)))) hit++;
    sum.words[1]!++;
    if (hit >= 6) sum.words[0]!++;
  }
  let extra = 0,
    total = 0;
  for (const { p, l } of dots) {
    total += l;
    if (!known[Math.floor(p.y / G) * gw + Math.floor(p.x / G)]) extra += l;
  }
  if (process.env.PAIRS) {
    // The page with its marks in red, beside the traced lines.
    const s2 = 1000 / w,
      sheet = createCanvas(2000, Math.round(h * s2)),
      z = sheet.getContext('2d'),
      put = (r: Raster, x: number) => {
        const q = createCanvas(r.width, r.height),
          e = q.getContext('2d'),
          d = e.createImageData(r.width, r.height);
        d.data.set(r.data);
        e.putImageData(d, 0, 0);
        z.drawImage(q, x, 0, 1000, sheet.height);
      };
    put(page, 0);
    put(
      drawObjects(lines, w, h, undefined, () => [20, 20, 20]),
      1000,
    );
    mkdirSync(process.env.PAIRS, { recursive: true });
    writeFileSync(`${process.env.PAIRS}/${basename(f).replace(/\.\w+$/, '')}.jpg`, sheet.toBuffer('image/jpeg', 80));
  }
  const share = ([a, b]: number[]) => (b ? Math.round((a! / b) * 1000) / 1000 : null);
  appendFileSync(
    out,
    `${JSON.stringify({ file: basename(f), size: `${w}x${h}`, paper: !!paper, rules: ex.stats.printedLines, strokes: lines.length, arrows: share(sum.arrows), boxes: share(sum.boxes), words: share(sum.words), extra: total ? Math.round((extra / total) * 1000) / 1000 : 0 })}\n`,
  );
}
