import type { Gray } from '../types';
import { boxBlur } from '../image/ops';
import { median } from '../math';

export interface LineEvidence {
  /** How much each pixel looks like part of a line, in ink levels. */
  data: Float32Array;
  /** What blank paper scores in this picture, and how much that varies. */
  base: number;
  spread: number;
}

const TURNS = 12;

/**
 * Looks for lines rather than dark pixels.
 *
 * A faint line is hardly darker than the paper's own noise at any one pixel, but it goes on being
 * so along its length. At every promising pixel, twelve directions are tried: the ink along a short
 * run must exceed the ink on *both* sides of it. Noise averages out along the run, and the edge of a
 * shadow has ink on one side only, so neither scores.
 */
export function lineEvidence(ink: Gray, unit: number): LineEvidence {
  const { width: w, height: h, data: d } = ink;
  const out = new Float32Array(w * h);
  const reach = [3.4, 7].map((v) => Math.max(2, v * unit)),
    half = Math.max(3, 5.5 * unit),
    steps = 7;
  const runs = reach.flatMap((far) =>
    Array.from({ length: TURNS }, (_, k) => {
      const a = (k * Math.PI) / TURNS,
        tx = Math.cos(a),
        ty = Math.sin(a);
      const at = new Int32Array(steps * 3);
      for (let s = 0; s < steps; s++) {
        const t = ((s / (steps - 1)) * 2 - 1) * half;
        [0, far, -far].forEach((o, side) => {
          at[s * 3 + side] = Math.round(ty * t + tx * o) * w + Math.round(tx * t - ty * o);
        });
      }
      return at;
    }),
  );
  const rim = Math.ceil(Math.hypot(half, reach[1]!)) + 1;
  const around = boxBlur(Float32Array.from(d), w, h, Math.round(9 * Math.max(0.6, unit)));
  const evidence = (i: number): number => {
    let best = -255;
    for (const at of runs) {
      let mid = 0,
        l = 0,
        r = 0;
      for (let s = 0; s < steps * 3; s += 3) {
        mid += d[i + at[s]!]!;
        l += d[i + at[s + 1]!]!;
        r += d[i + at[s + 2]!]!;
      }
      // The weaker side counts, and less so when the other is far stronger, as at the edge of a shadow.
      const step = l > r ? l - r : r - l;
      const sum = mid - (l > r ? l : r) - (step > 14 * steps ? step * 0.45 : 0);
      if (sum > best) best = sum;
    }
    return best / steps;
  };
  const blank: number[] = [];
  for (let y = rim; y < h - rim; y++)
    for (let x = rim; x < w - rim; x++) {
      const i = y * w + x;
      const probe = (x + y * 7) % 41 === 0;
      if (!probe && d[i]! - around[i]! < 1.5) continue;
      const e = evidence(i);
      out[i] = e;
      if (probe) blank.push(e);
    }
  const base = blank.length ? median(blank) : 0;
  const spread = blank.length ? Math.max(0.35, 1.48 * median(blank.map((v) => Math.abs(v - base)))) : 1;
  return { data: out, base, spread };
}
