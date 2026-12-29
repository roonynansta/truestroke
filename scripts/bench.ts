/** Measures the engine and compares extraction methods on the synthetic drawings, whose true lines are known. */
import { arch, cpus, platform, totalmem } from 'node:os';
import type { ExtractMode, Gray, Point, VectorObject } from '@truestroke/core';
import {
  DEFAULT_EXTRACT,
  DEFAULT_GEOMETRY,
  DEFAULT_TONE,
  EXTRACT_MODES,
  boxBlur,
  correctTone,
  countNodes,
  extractDrawing,
  flatOf,
  gaussianBlur,
  histogram,
  otsu,
  pixelUnit,
  refineDefaultsFor,
  refineDrawing,
  removeSpecks,
  skeletonize,
  straightenScan,
  toGray,
} from '@truestroke/core';
import { curve } from './lib/draw';
import { DRAWINGS } from './lib/drawings';
import { renderDrawing } from './lib/render';

const only = process.argv[2] ?? 'all';
const MODE: Record<string, Exclude<ExtractMode, 'custom'>> = {
  '02': 'ink',
  '04': 'ink',
  '05': 'technical',
  '06': 'ink',
  '07': 'ink',
  '08': 'ink',
  '11': 'ink',
  '12': 'rough',
};

function near(list: Point[], r: number) {
  const g = new Map<number, Point[]>(),
    key = (x: number, y: number) => Math.floor(x / r) * 65536 + Math.floor(y / r);
  for (const p of list) {
    const k = key(p.x, p.y),
      l = g.get(k);
    if (l) l.push(p);
    else g.set(k, [p]);
  }
  return (q: Point) => {
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) for (const p of g.get(key(q.x + i * r, q.y + j * r)) ?? []) if (Math.hypot(p.x - q.x, p.y - q.y) <= r) return true;
    return false;
  };
}
function f1(truth: Point[], found: Point[], all: Point[], r: number) {
  if (!found.length) return { recall: 0, precision: 0, f: 0 };
  const recall = truth.filter(near(found, r)).length / truth.length,
    precision = found.filter(near(all, r)).length / found.length;
  return { recall, precision, f: (2 * recall * precision) / (recall + precision || 1) };
}
const maskPoints = (s: Uint8Array, w: number): Point[] => {
  const o: Point[] = [];
  for (let i = 0; i < s.length; i++) if (s[i]) o.push({ x: i % w, y: (i / w) | 0 });
  return o;
};
const dots = (objs: VectorObject[]): Point[] =>
  objs
    .filter((o) => o.kind === 'stroke')
    .flatMap((o) =>
      o.paths.flatMap((p) => {
        const f = flatOf(p),
          out: Point[] = [];
        for (let i = 0; i + 3 < f.length; i += 3) {
          const n = Math.max(1, Math.ceil(Math.hypot(f[i + 3]! - f[i]!, f[i + 4]! - f[i + 1]!) / 2));
          for (let k = 0; k < n; k++) out.push({ x: f[i]! + ((f[i + 3]! - f[i]!) * k) / n, y: f[i + 1]! + ((f[i + 4]! - f[i + 1]!) * k) / n });
        }
        return out;
      }),
    );
const pct = (v: number) => (v * 100).toFixed(1).padStart(6);

if (only !== 'speed') {
  const size = 1000,
    reach = 3.5;
  console.log('\nLines found, F1 % (balance of found and false), 1000 px synthetic drawings, reach 3.5 px');
  console.log('drawing                 Otsu global  adaptive mean   TrueStroke   (recall / precision)');
  const sums = [0, 0, 0];
  let n = 0;
  for (const d of DRAWINGS) {
    if (d.id.startsWith('10')) continue;
    const r = renderDrawing(d, size),
      scan = correctTone(straightenScan(r.image, DEFAULT_GEOMETRY, 3000), DEFAULT_TONE);
    const lines = r.truth.filter((t) => !t.fill),
      truth = lines.flatMap((t) => {
        let l = 0;
        const s = t.points.map((p, i) => (l += i ? Math.hypot(p.x - t.points[i - 1]!.x, p.y - t.points[i - 1]!.y) : 0));
        return t.points.filter((_, i) => i % 2 === 0 && Math.abs(s[i]! - l / 2) >= t.gap / 2);
      }),
      all = r.truth.flatMap((t) => t.points);
    const photo = toGray(r.image),
      dark: Gray = { ...photo, data: photo.data.map((v) => 255 - v) },
      soft = gaussianBlur(dark, 0.8);
    const thin = (m: Uint8Array) => {
      removeSpecks(m, soft, 12, 0);
      return maskPoints(skeletonize(m, size, size), size);
    };
    const t = otsu(histogram(soft.data)),
      a = f1(truth, thin(soft.data.map((v) => (v > t ? 1 : 0))), all, reach);
    const mean = boxBlur(Float32Array.from(soft.data), size, size, 12),
      b = f1(truth, thin(soft.data.map((v, i) => (v > mean[i]! + 8 ? 1 : 0))), all, reach);
    const mode = MODE[d.id.slice(0, 2)] ?? 'pencil',
      ex = extractDrawing(scan, { ...DEFAULT_EXTRACT, mode, strategy: 'centerline', color: '#000000', ...EXTRACT_MODES[mode] }),
      c = f1(truth, dots(ex.objects), all, reach);
    [a.f, b.f, c.f].forEach((v, i) => (sums[i]! += v));
    n++;
    console.log(`${d.id.padEnd(22)} ${pct(a.f)}       ${pct(b.f)}        ${pct(c.f)}      ${pct(c.recall)} /${pct(c.precision)}`);
  }
  console.log(`${'mean'.padEnd(22)} ${pct(sums[0]! / n)}       ${pct(sums[1]! / n)}        ${pct(sums[2]! / n)}`);

  console.log('\nDistance from the intended curve, px (drawings 01 and 11, tremor added on purpose)');
  for (const id of ['01', '11']) {
    const d = DRAWINGS.find((q) => q.id.startsWith(id))!,
      r = renderDrawing(d, size),
      scan = correctTone(r.image, DEFAULT_TONE),
      mode = MODE[id] ?? 'pencil';
    const ex = extractDrawing(scan, { ...DEFAULT_EXTRACT, mode, strategy: 'centerline', color: '#000000', ...EXTRACT_MODES[mode] }),
      truth = d.lines.flatMap((l) => curve(l, 1));
    const err = (o: VectorObject[]) => {
      const p = dots(o);
      let s = 0;
      for (const q of p) {
        let b = 1e9;
        for (const t of truth) b = Math.min(b, Math.hypot(t.x - q.x, t.y - q.y));
        s += b;
      }
      return s / p.length;
    };
    const row = [0, 25, 50, 75, 100].map((strength) => {
      const o = refineDrawing(ex.objects, ex.gaps, { ...refineDefaultsFor(size, size), strength }, pixelUnit(size, size));
      return `${strength}: ${err(o.objects).toFixed(2)} (${countNodes(o.objects)} pts)`;
    });
    console.log(`${d.id.padEnd(22)} traced ${err(ex.objects).toFixed(2)} (${countNodes(ex.objects)} pts); strength ${row.join(', ')}`);
  }
}

if (only !== 'quality') {
  console.log(
    `\nEngine time, ms (Node ${process.version}, ${platform()} ${arch()}, ${cpus().length} x ${cpus()[0]!.model}, ${(totalmem() / 1e9).toFixed(0)} GB, no GPU)`,
  );
  console.log('picture        straighten+light    lines    refine    total');
  const cat = DRAWINGS.find((q) => q.id.startsWith('09'))!;
  for (const [w, h] of [
    [512, 512],
    [1024, 1024],
    [2048, 2048],
    [4000, 3000],
  ] as const) {
    const s = Math.min(w, h),
      r = renderDrawing(cat, s).image,
      photo = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(235) };
    for (let y = 0; y < s; y++) photo.data.set(r.data.subarray(y * s * 4, (y + 1) * s * 4), (y * w + ((w - s) >> 1)) * 4);
    const runs = Array.from({ length: 3 }, () => {
      const a = performance.now(),
        scan = correctTone(straightenScan(photo, { ...DEFAULT_GEOMETRY, straighten: 0.5 }, 4096), DEFAULT_TONE),
        b = performance.now(),
        ex = extractDrawing(scan, { ...DEFAULT_EXTRACT, mode: 'pencil', strategy: 'centerline', color: '#000000', ...EXTRACT_MODES.pencil }),
        c = performance.now();
      refineDrawing(ex.objects, ex.gaps, refineDefaultsFor(w, h), pixelUnit(w, h));
      return [b - a, c - b, performance.now() - c];
    });
    const mid = [0, 1, 2].map((i) => runs.map((q) => q[i]!).sort((p, q) => p - q)[1]!);
    console.log(
      `${`${w} x ${h}`.padEnd(14)} ${mid.map((v) => v.toFixed(0).padStart(10)).join('  ')} ${mid
        .reduce((p, q) => p + q, 0)
        .toFixed(0)
        .padStart(9)}`,
    );
  }
}
