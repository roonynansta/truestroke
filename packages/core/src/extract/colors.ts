import { boxBlur } from '../image/ops';
import type { InkChannels, Rgb } from '../image/ink';
import { colourfulness, fromHex, inkDirection, inkDistance, toHex } from '../image/ink';
import type { VectorObject } from '../vector/object';
import type { RawPath } from './trace';
import type { ExtractParams, ExtractStats } from './extract';

interface Look {
  /** Light the ink takes away, gathered over the line and the soft rim around it. */
  taken: Rgb;
  weight: number;
}
interface Pen {
  dir: Rgb;
  weight: number;
  members: Look[];
}
/** Pens less apart than this are one pen: light, pressure and paper shift a colour that much. */
const SAME = 0.36;
const GREY = 0.16;
const GREY_PEN = inkDirection([128, 128, 128]);

/**
 * Phones store colour at a lower resolution than brightness, so a thin red line is saved as a dark
 * grey-red core with a pink glow. Averaging over the glow, less the paper further out, brings the
 * pen's real colour back.
 */
export function gather(ink: InkChannels, marks: Uint8Array, unit: number): Glow {
  // Colour is coarse to begin with, so a reduced copy loses nothing.
  const cell = Math.max(1, Math.round(2 * unit)),
    w = Math.ceil(ink.width / cell),
    h = Math.ceil(ink.height / cell);
  const shrink = (src: Uint8Array) => {
    const out = new Float32Array(w * h),
      n = new Uint8Array(w * h);
    for (let y = 0; y < ink.height; y++)
      for (let x = 0; x < ink.width; x++) {
        const k = ((y / cell) | 0) * w + ((x / cell) | 0);
        out[k]! += src[y * ink.width + x]!;
        n[k]!++;
      }
    for (let k = 0; k < out.length; k++) out[k]! /= n[k]!;
    return out;
  };
  const r = Math.max(1, Math.round((5 * unit) / cell)),
    R = Math.max(r + 1, Math.round((24 * unit) / cell));
  // Leave the glow out of what counts as paper.
  const clear = boxBlur(shrink(marks), w, h, r).map((v) => (v < 0.003 ? 1 : 0)),
    share = boxBlur(clear, w, h, R);
  const planes = ink.planes.map((p) => {
    const small = shrink(p),
      near = boxBlur(small, w, h, r),
      far = boxBlur(
        small.map((v, i) => v * clear[i]!),
        w,
        h,
        R,
      );
    for (let i = 0; i < near.length; i++) near[i] = near[i]! - (share[i]! > 0.02 ? far[i]! / share[i]! : 0);
    return near;
  });
  return { planes, w, h, cell };
}
export interface Glow {
  planes: Float32Array[];
  w: number;
  h: number;
  cell: number;
}

/** Cuts a traced line where one pen takes over from another, as where a red line runs into a blue one. */
export function splitByPen(r: RawPath, glow: Glow, unit: number): RawPath[] {
  const n = r.points.length / 3,
    run = Math.max(6, Math.round(18 * unit));
  if (n < run * 2) return [r];
  const { planes, w, h, cell } = glow,
    seen = Array.from({ length: n }, (_, i) => {
      const x = Math.floor(r.points[i * 3]! / cell),
        y = Math.floor(r.points[i * 3 + 1]! / cell),
        ok = x >= 0 && y >= 0 && x < w && y < h;
      return [0, 1, 2].map((k) => (ok ? Math.max(0, planes[k]![y * w + x]!) : 0)) as Rgb;
    });
  /** Ink along the `run` points from `i` on. */
  const along = (i: number): Rgb => {
    const sum: Rgb = [0, 0, 0];
    for (let k = i; k < i + run; k++) for (let c = 0; c < 3; c++) sum[c]! += seen[((k % n) + n) % n]![c]!;
    return sum.map((v) => v / run) as Rgb;
  };
  // How different the pen just before each point is from the pen just after it.
  const first = r.closed ? 0 : run,
    last = r.closed ? n : n - run + 1,
    change = new Float32Array(n);
  for (let i = first; i < last; i++) {
    const a = along(i - run),
      b = along(i);
    if (Math.min(a[0] + a[1] + a[2], b[0] + b[1] + b[2]) >= 12) change[i] = inkDistance(inkDirection(a), inkDirection(b));
  }
  const cuts: number[] = [];
  for (;;) {
    let at = -1,
      far = 0.45;
    for (let i = first; i < last; i++) {
      if (change[i]! <= far) continue;
      const near = cuts.some((c) => Math.min(Math.abs(c - i), r.closed ? n - Math.abs(c - i) : n) < run);
      if (!near) [at, far] = [i, change[i]!];
    }
    if (at < 0) break;
    cuts.push(at);
  }
  if (cuts.length < (r.closed ? 2 : 1)) return [r];
  cuts.sort((a, b) => a - b);
  if (!r.closed) return [0, ...cuts].map((from, i) => ({ points: r.points.slice(from * 3, ((cuts[i] ?? n - 1) + 1) * 3), closed: false }));
  const twice = [...r.points, ...r.points];
  return cuts.map((from, i) => ({ points: twice.slice(from * 3, ((cuts[i + 1] ?? cuts[0]! + n) + 1) * 3), closed: false }));
}

function lookOf(o: VectorObject, { planes, w, h, cell }: Glow): Look | null {
  const sum: Rgb = [0, 0, 0];
  let n = 0;
  for (const r of o.raw ?? [])
    for (let i = 0; i < r.points.length; i += 6) {
      const x = Math.floor(r.points[i]! / cell),
        y = Math.floor(r.points[i + 1]! / cell);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      for (let k = 0; k < 3; k++) sum[k]! += planes[k]![y * w + x]!;
      n++;
    }
  return n ? { taken: sum.map((v) => Math.max(0, v / n)) as Rgb, weight: n } : null;
}

/**
 * Gives every stroke the colour of the pen that drew it.
 *
 * Strokes are grouped by the light their ink takes away, whatever the pressure, so one pen gives one
 * colour. Pale strokes are pale through their opacity. Black and grey pens use the artist's own dark colour.
 */
export function colorByInk(objects: VectorObject[], glow: Glow, p: ExtractParams, stats: ExtractStats): VectorObject[] {
  if (!objects.length) return objects;
  const seen = objects.map((o) => lookOf(o, glow));
  const pens: Pen[] = [];
  const order = seen
    .map((_, i) => i)
    .filter((i) => seen[i])
    .sort((a, b) => strength(seen[b]) - strength(seen[a]));
  // Clear strokes say which pens there are; a stroke too pale to be sure of joins the nearest.
  const sure = strength(seen[order[Math.floor(order.length * 0.1)]!]) * 0.5;
  const penOf = new Map<number, Pen>();
  for (const i of order) {
    const s = seen[i]!;
    let dir = inkDirection(s.taken);
    const raw = dir;
    if (colourfulness(dir) < GREY) dir = GREY_PEN;
    let best: Pen | null = null,
      near = strength(s) >= sure ? SAME : SAME * 2;
    // Phones also dull a pale line's colour. One that is greyish, but greyish towards a pen in use, is that pen's.
    if (colourfulness(raw) < GREY * 1.8) for (const q of pens) if (leansTowards(raw, q.dir)) dir = q.dir;
    for (const q of pens) {
      const d = inkDistance(q.dir, dir);
      if (d < near) [best, near] = [q, d];
    }
    if (!best) pens.push((best = { dir, weight: 0, members: [] }));
    best.members.push(s);
    best.weight += s.weight;
    penOf.set(i, best);
  }
  // Marks of a colour that hardly occurs are stray readings of the nearest real pen.
  const all = pens.reduce((s, q) => s + q.weight, 0);
  const real: Pen[] = [];
  for (const q of [...pens].sort((a, b) => b.weight - a.weight)) if (q.weight >= all * 0.03 && !isMixture(q, real)) real.push(q);
  const nearest = (q: Pen) => (real.includes(q) || !real.length ? q : real.reduce((a, b) => (inkDistance(b.dir, q.dir) < inkDistance(a.dir, q.dir) ? b : a)));
  const looks = new Map<Pen, { color: string; skipped: boolean; strokes: number }>();
  for (const q of real) {
    const color = colourfulness(q.dir) < GREY ? p.color : penColor(q);
    looks.set(q, { color, strokes: 0, skipped: p.skipInks.some((k) => alike(k, color)) });
  }
  const out: VectorObject[] = [];
  objects.forEach((o, i) => {
    const pen = penOf.get(i),
      look = pen && looks.get(nearest(pen));
    if (!look) return void out.push(o);
    look.strokes++;
    if (look.skipped) return;
    out.push(p.colors === 'drawn' ? { ...o, color: look.color } : o);
  });
  stats.inks = [...looks.values()].map(({ color, strokes, skipped }) => ({ color, strokes, skipped }));
  return out;
}
/** Where two pens cross or run side by side, a photo blends them. That is not a third pen. */
function isMixture(q: Pen, bigger: Pen[]): boolean {
  for (const a of bigger)
    for (const b of bigger) {
      if (a === b || q.weight > Math.min(a.weight, b.weight) * 0.4) continue;
      for (let t = 0.2; t < 0.85; t += 0.1) {
        const m = a.dir.map((v, k) => v * t + b.dir[k]! * (1 - t)) as Rgb,
          l = Math.hypot(...m);
        if (inkDistance(m.map((v) => v / l) as Rgb, q.dir) < 0.16) return true;
      }
    }
  return false;
}

/** Whether a dull colour lies on the way from grey to a pen's own colour. True grey points nowhere. */
function leansTowards(dir: Rgb, pen: Rgb): boolean {
  const a = dir.map((v, k) => v - GREY_PEN[k]!),
    b = pen.map((v, k) => v - GREY_PEN[k]!),
    la = Math.hypot(...a),
    lb = Math.hypot(...b),
    dot = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  return lb > GREY && la > lb * 0.2 && dot > 0.8 * la * lb;
}

/** The pen at full strength, read from its most vivid strokes. */
function penColor(q: Pen): string {
  const vivid = q.members.map((m) => ({ d: inkDirection(m.taken), w: m.weight * strength(m) })).sort((a, b) => colourfulness(b.d) - colourfulness(a.d));
  const all = vivid.reduce((s, v) => s + v.w, 0),
    sum: Rgb = [0, 0, 0];
  let used = 0;
  for (const v of vivid) {
    if (used > all * 0.4) break;
    used += v.w;
    for (let k = 0; k < 3; k++) sum[k]! += v.d[k]! * v.w;
  }
  const depth = 1.45 / Math.max(1e-6, ...sum);
  return toHex(sum.map((v) => 255 * Math.exp(-v * depth)) as Rgb);
}
const strength = (s: { taken: Rgb } | null | undefined): number => (s ? s.taken[0] + s.taken[1] + s.taken[2] : 0);
const alike = (a: string, b: string): boolean => {
  const p = fromHex(a),
    q = fromHex(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 70;
};
