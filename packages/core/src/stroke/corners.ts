import type { Samples } from './polyline';
import { lerp } from '../math';

/**
 * Finds deliberate corners.
 *
 * The turn at a point is measured over a short and a long reach. On a curve the turn grows with
 * the reach; at a corner it is already complete at the short one. Tremor does the opposite: it
 * turns sharply up close and vanishes further out. Only turns that hold at both reaches count.
 *
 * @param reach  short reach in samples; choose it longer than the tremor
 * @param keep   0..1 corner preservation; higher keeps gentler corners
 */
export function findCorners(s: Samples, reach: number, keep: number): number[] {
  const { n, closed, x, y } = s;
  const near = Math.max(2, Math.round(reach));
  const far = near * 2;
  if (n < near * 2 + 1) return [];
  const limit = (lerp(75, 26, keep) * Math.PI) / 180;
  const turn = (i: number, r: number): number => {
    const a = closed ? (i - r + n * 4) % n : Math.max(0, i - r);
    const b = closed ? (i + r) % n : Math.min(n - 1, i + r);
    const ux = x[i]! - x[a]!,
      uy = y[i]! - y[a]!,
      vx = x[b]! - x[i]!,
      vy = y[b]! - y[i]!;
    if (Math.hypot(ux, uy) < 1e-6 || Math.hypot(vx, vy) < 1e-6) return 0;
    return Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
  };
  const score = new Float64Array(n);
  const lo = closed ? 0 : Math.max(2, near >> 1),
    hi = closed ? n - 1 : n - 1 - Math.max(2, near >> 1);
  for (let i = lo; i <= hi; i++) {
    const t1 = turn(i, near);
    if (t1 < limit) continue;
    const t2 = turn(i, far);
    if (t2 < limit * 0.7) continue;
    // Concentration: 1 for a true corner, about 0.5 for a circular arc.
    const tight = t1 / Math.max(t2, 1e-6);
    if (tight > 0.68 || t1 > 1.75) score[i] = t1;
  }
  const out: number[] = [];
  for (let i = lo; i <= hi; i++) {
    if (!score[i]) continue;
    let top = true;
    for (let k = 1; k <= near && top; k++) {
      const l = closed ? (i - k + n) % n : i - k,
        r = closed ? (i + k) % n : i + k;
      if ((l >= 0 && score[l]! >= score[i]! && !(score[l] === score[i] && l > i)) || (r < n && score[r]! > score[i]!)) top = false;
    }
    if (top) out.push(i);
  }
  return out;
}

/** Least-squares weights that give the value, slope and bend at 0 of a parabola through samples first..last. */
const fits = new Map<string, { at: Float64Array; slope: Float64Array; bend: Float64Array }>();
function parabola(first: number, last: number) {
  const key = `${first},${last}`,
    known = fits.get(key);
  if (known) return known;
  const m = [0, 0, 0, 0, 0];
  for (let t = first; t <= last; t++) for (let k = 0; k < 5; k++) m[k]! += t ** k;
  const [a, b, c, d, e] = m as [number, number, number, number, number];
  // Inverse of the symmetric matrix [[a,b,c],[b,c,d],[c,d,e]].
  const A = c * e - d * d,
    B = c * d - b * e,
    C = b * d - c * c,
    D = a * e - c * c,
    E = b * c - a * d,
    F = a * c - b * b,
    det = a * A + b * B + c * C;
  const row = (p: number, q: number, r: number) =>
    Float64Array.from({ length: last - first + 1 }, (_, i) => (p + q * (first + i) + r * (first + i) ** 2) / det);
  const out = { at: row(A, B, C), slope: row(B, D, E), bend: row(C, E, F) };
  if (fits.size > 400) fits.clear();
  fits.set(key, out);
  return out;
}

/**
 * Finds corners that are too gentle to stand out up close: the edge of a box in perspective, the notch between two
 * arcs. A smooth curve is fitted to the line on each side of a point. Where the two arrive in clearly different
 * directions, and the difference is larger than the shake of the hand could cause, there is a corner.
 *
 * @param arm  how far to look to each side, in samples
 */
export function findKinks(s: Samples, arm: number, keep: number): number[] {
  const { n, closed, x, y } = s,
    least = Math.max(7, Math.round(arm * 0.35)),
    skip = Math.max(1, Math.round(arm * 0.05));
  if (n < least * 2 + 1) return [];
  const limit = (lerp(60, 24, keep) * Math.PI) / 180;
  const score = new Float64Array(n);
  const side = (i: number, dir: 1 | -1) => {
    const room = closed ? n >> 1 : dir > 0 ? n - 1 - i : i,
      last = Math.min(arm, room);
    if (last < least) return null;
    const w = parabola(skip, last);
    let px = 0,
      py = 0,
      ax = 0,
      ay = 0,
      bx = 0,
      by = 0;
    for (let k = skip; k <= last; k++) {
      const j = (i + dir * k + n) % n,
        q = k - skip;
      px += w.at[q]! * x[j]!;
      py += w.at[q]! * y[j]!;
      ax += w.slope[q]! * x[j]!;
      ay += w.slope[q]! * y[j]!;
      bx += w.bend[q]! * x[j]!;
      by += w.bend[q]! * y[j]!;
    }
    let miss = 0;
    for (let k = skip; k <= last; k++) {
      const j = (i + dir * k + n) % n;
      miss += (px + ax * k + bx * k * k - x[j]!) ** 2 + (py + ay * k + by * k * k - y[j]!) ** 2;
    }
    return { px, py, ax, ay, bow: (Math.hypot(bx, by) * last * last) / 4, doubt: Math.sqrt(miss / (last - skip + 1)) / last };
  };
  for (let i = closed ? 0 : least; i < (closed ? n : n - least); i++) {
    const a = side(i, -1),
      b = side(i, 1);
    if (!a || !b) continue;
    const ux = -a.ax,
      uy = -a.ay,
      turn = Math.abs(Math.atan2(ux * b.ay - uy * b.ax, ux * b.ax + uy * b.ay));
    if (turn < Math.max(limit, 18 * Math.max(a.doubt, b.doubt))) continue;
    // Both sides have to arrive at this very point, or it is a rounded corner and stays round.
    if (Math.hypot(a.px - b.px, a.py - b.py) > arm * 0.07 * s.step) continue;
    const off = Math.hypot((a.px + b.px) / 2 - x[i]!, (a.py + b.py) / 2 - y[i]!);
    if (off > arm * s.step * (Math.max(a.bow, b.bow) < arm * s.step * 0.035 ? 0.045 : 0.02)) continue;
    score[i] = turn;
  }
  return peaks(score, Math.max(least, arm >> 1), closed);
}

function peaks(score: Float64Array, near: number, closed: boolean): number[] {
  const n = score.length,
    out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!score[i]) continue;
    let top = true;
    for (let k = 1; k <= near && top; k++) {
      const l = closed ? (i - k + n) % n : i - k,
        r = closed ? (i + k) % n : i + k;
      if ((l >= 0 && score[l]! >= score[i]!) || (r < n && score[r]! > score[i]!)) top = false;
    }
    if (top) out.push(i);
  }
  return out;
}
