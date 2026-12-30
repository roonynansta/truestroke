import type { Path } from './bezier';
import { node } from './bezier';
import { findCorners, findKinks } from './corners';
import type { Samples } from './polyline';

export interface Circle {
  x: number;
  y: number;
  r: number;
}

/** The circle that lies closest to a set of points, or null when they lie on a line. */
export function circleFit(x: Float64Array, y: Float64Array, from = 0, to = x.length): Circle | null {
  const n = to - from;
  let mx = 0,
    my = 0;
  for (let i = from; i < to; i++) {
    mx += x[i]! / n;
    my += y[i]! / n;
  }
  let suu = 0,
    svv = 0,
    suv = 0,
    a = 0,
    b = 0;
  for (let i = from; i < to; i++) {
    const u = x[i]! - mx,
      v = y[i]! - my,
      q = u * u + v * v;
    suu += u * u;
    svv += v * v;
    suv += u * v;
    a += u * q;
    b += v * q;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-9) return null;
  const cu = (a * svv - b * suv) / (2 * det),
    cv = (b * suu - a * suv) / (2 * det);
  return { x: mx + cu, y: my + cv, r: Math.sqrt(cu * cu + cv * cv + (suu + svv) / n) };
}

export interface Round extends Circle {
  /** Angle at which the sound part begins, and how far it runs from there; minus is against the clock's own sense. */
  start: number;
  sweep: number;
  /** All the way round. */
  whole: boolean;
}

/** How far a hand may be off, as a part of the radius: at any one point, on the whole, drawn out to an oval, and to an egg. */
const LIMITS = { most: 0.165, spread: 0.07, oval: 0.085, egg: 0.035 };

/**
 * Whether a line was plainly meant as a circle, and which one.
 *
 * Nobody draws a true circle by hand, but what a hand makes of one is easy to tell from an egg, a potato, a head with a
 * narrow chin or a stop sign: it is about as wide as it is high, it is not drawn out to one side, and it has no corners.
 * These limits were set on circles and near circles that thousands of people drew (see docs/ENGINE.md). In doubt the
 * answer is no.
 *
 * `held` says which ends rest on another line. A circle that runs behind something shows only a part of itself; that part
 * counts when both ends stop at what hides them. Without that, an open curve is a C, a moon or a smile and stays one.
 */
export function roundOf(s: Samples, unit: number, held: readonly [boolean, boolean] = [false, false], sharpness = 0.6): Round | null {
  const { n, step } = s;
  if (n < 16) return null;
  // Ends hook, stop short or overlap, so a little of each may be left out of the judgement.
  const cuts = s.closed ? [0] : [0, 0.03, 0.06, 0.1, 0.14];
  let best: { a: number; b: number; c: Circle; sweep: number } | null = null;
  for (const p of cuts)
    for (const q of cuts) {
      const a = Math.round(n * p),
        b = n - Math.round(n * q);
      if ((best && b - a <= best.b - best.a) || b - a < 14) continue;
      const c = circleFit(s.x, s.y, a, b);
      if (!c) continue;
      const sweep = looksRound(s, a, b, c);
      if (sweep) best = { a, b, c, sweep };
    }
  if (!best) return null;
  const { a, b, c } = best;
  // What was left out may hook or stop short, but it may not go its own way, like the dip at the top of an apple.
  for (let i = 0; i < n; i++) if ((i < a || i >= b) && Math.abs(Math.hypot(s.x[i]! - c.x, s.y[i]! - c.y) / c.r - 1) > 0.2) return null;
  // Letters and dots are not worth it, and a small ring is as likely an o as a circle.
  const width = s.w.reduce((q, v) => q + v, 0) / n;
  if (c.r < Math.max(11 * unit, width * 1.8)) return null;
  const reach = (7 * unit + width * 0.5) / step,
    rim = Math.max(reach * 1.5, n * 0.06);
  const inner = (k: number) => s.closed || (k > a + rim && k < b - rim);
  if (findCorners(s, reach, sharpness).some(inner)) return null;
  if (c.r > 30 * unit && findKinks(s, Math.round((c.r * 0.45) / step), 0.8).filter(inner).length > 1) return null;

  const at = (k: number) => Math.atan2(s.y[k]! - c.y, s.x[k]! - c.x),
    full = s.closed || meets(s, c, best.sweep, width, held);
  if (!full) {
    if (!held[0] || !held[1] || Math.abs(best.sweep) < 3.3) return null;
  }
  return { ...c, start: at(a), sweep: full ? Math.sign(best.sweep) * Math.PI * 2 : best.sweep, whole: full };
}

/** An open ring whose two ends reach each other, or nearly. */
function meets(s: Samples, c: Circle, sweep: number, width: number, held: readonly [boolean, boolean]): boolean {
  const l = s.n - 1;
  // The hand came round and went on over its own start.
  if (Math.abs(sweep) > 6.1) return true;
  // With both ends on another line, a gap wider than the pen is where the circle goes behind it.
  return Math.abs(sweep) > 5.2 && Math.hypot(s.x[0]! - s.x[l]!, s.y[0]! - s.y[l]!) < (held[0] && held[1] ? width * 2 : c.r * 0.3);
}

/** The angle a stretch runs around the circle if it follows it closely enough, else 0. */
function looksRound(s: Samples, a: number, b: number, c: Circle): number {
  const m = b - a;
  let sum = 0,
    c2 = 0,
    s2 = 0,
    c3 = 0,
    s3 = 0,
    sweep = 0,
    back = 0,
    last = 0;
  for (let i = a; i < b; i++) {
    const dx = s.x[i]! - c.x,
      dy = s.y[i]! - c.y,
      e = Math.hypot(dx, dy) / c.r - 1,
      t = Math.atan2(dy, dx);
    if (Math.abs(e) > LIMITS.most) return 0;
    sum += e * e;
    c2 += e * Math.cos(2 * t);
    s2 += e * Math.sin(2 * t);
    c3 += e * Math.cos(3 * t);
    s3 += e * Math.sin(3 * t);
    if (i > a) {
      let d = t - last;
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      sweep += d;
      if (d * sweep < 0) back += Math.abs(d);
    }
    last = t;
  }
  const spread = Math.sqrt(sum / m),
    turn = Math.abs(sweep);
  if (turn < 3.2 || turn > 7.4 || back > 0.35) return 0;
  // Less of a circle in view has to say it more clearly.
  const share = Math.min(1, turn / 6);
  if (spread > LIMITS.spread * share ** 1.5) return 0;
  // An egg is a little of an oval and a little lopsided, so the two count together.
  if (Math.hypot((2 * Math.hypot(c2, s2)) / m / LIMITS.oval, (2 * Math.hypot(c3, s3)) / m / LIMITS.egg) > 1.1) return 0;
  return sweep;
}

/** Samples that lie on the circle, as many as `like` has, with its thickness. */
export function onCircle(c: Round, like: Samples): Samples {
  const { n } = like,
    parts = c.whole ? n : n - 1,
    x = new Float64Array(n),
    y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = c.start + (c.sweep * i) / parts;
    x[i] = c.x + Math.cos(a) * c.r;
    y[i] = c.y + Math.sin(a) * c.r;
  }
  return { x, y, w: like.w, n, closed: c.whole, step: (Math.abs(c.sweep) * c.r) / parts };
}

/** The circle, or the part of it that shows, as a path with as few points as it needs. */
export function roundPath(c: Round, w: Float64Array): Path {
  const parts = Math.max(2, Math.ceil(Math.abs(c.sweep) / (Math.PI / 2) - 1e-6)),
    step = c.sweep / parts,
    h = (4 / 3) * Math.tan(step / 4) * c.r;
  return {
    closed: c.whole,
    nodes: Array.from({ length: c.whole ? parts : parts + 1 }, (_, i) => {
      const a = c.start + step * i,
        q = node(c.x + Math.cos(a) * c.r, c.y + Math.sin(a) * c.r, w[Math.min(w.length - 1, Math.round((w.length * i) / parts))]!),
        tx = -Math.sin(a) * h,
        ty = Math.cos(a) * h;
      if (c.whole || i < parts) {
        q.outX = tx;
        q.outY = ty;
      }
      if (c.whole || i > 0) {
        q.inX = -tx;
        q.inY = -ty;
      }
      return q;
    }),
  };
}

/** The same circle with its part running, the same way round, from one point to another. */
export function between(c: Round, ax: number, ay: number, bx: number, by: number): Round {
  const start = Math.atan2(ay - c.y, ax - c.x),
    full = Math.PI * 2;
  let sweep = Math.atan2(by - c.y, bx - c.x) - start;
  while (sweep <= 0) sweep += full;
  while (sweep > full) sweep -= full;
  return { ...c, start, sweep: c.sweep < 0 ? sweep - full : sweep, whole: false };
}

/** Where the circle runs into a line, within `reach` of a point: all crossings, each with its distance from that point. */
export function meetsLine(c: Circle, { x, y, n, closed }: Samples, nx: number, ny: number, reach: number): { x: number; y: number; d: number }[] {
  const out: { x: number; y: number; d: number }[] = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n,
      dx = x[j]! - x[i]!,
      dy = y[j]! - y[i]!,
      fx = x[i]! - c.x,
      fy = y[i]! - c.y,
      a = dx * dx + dy * dy,
      b = fx * dx + fy * dy,
      q = b * b - a * (fx * fx + fy * fy - c.r * c.r);
    if (q < 0 || !a) continue;
    for (const t of [(-b - Math.sqrt(q)) / a, (-b + Math.sqrt(q)) / a]) {
      if (t < 0 || t > 1) continue;
      const px = x[i]! + dx * t,
        py = y[i]! + dy * t,
        d = Math.hypot(px - nx, py - ny);
      if (d < reach) out.push({ x: px, y: py, d });
    }
  }
  return out;
}

/** Whether an open path already is a part of a true circle. */
export function isRound(p: Path): boolean {
  const n = p.nodes.length;
  if (n < 4) return false;
  const c = circleFit(
    Float64Array.from(p.nodes, (q) => q.x),
    Float64Array.from(p.nodes, (q) => q.y),
  );
  return !!c && p.nodes.every((q) => Math.abs(Math.hypot(q.x - c.x, q.y - c.y) - c.r) < c.r * 0.002);
}
