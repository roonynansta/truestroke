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
