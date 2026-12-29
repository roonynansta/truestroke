import type { Path, Point, RawPath } from '@truestroke/core';
import { flattenPath } from '@truestroke/core';

/** Deterministic wobble with several short waves, like a trembling hand. */
export const wobble = (i: number, amp: number, wave = 22): number =>
  amp * (0.6 * Math.sin((i * 2 * Math.PI) / wave) + 0.4 * Math.sin((i * 2 * Math.PI) / (wave * 0.61) + 1.3));

export function rawFrom(f: (t: number) => Point, n: number, closed = false, amp = 0, w = 4): RawPath {
  const points: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (closed ? n : n - 1),
      p = f(t),
      q = f(t + 1e-4),
      l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const d = wobble(i, amp);
    points.push(p.x - ((q.y - p.y) / l) * d, p.y + ((q.x - p.x) / l) * d, w);
  }
  return { points, closed };
}

/** Mean and largest distance from a finished path to the intended curve. */
export function errorTo(path: Path | RawPath, truth: Point[]): { mean: number; max: number } {
  const f = 'nodes' in path ? flattenPath(path) : path.points;
  let sum = 0,
    max = 0;
  for (let i = 0; i < f.length; i += 3) {
    let best = Infinity;
    for (let k = 0; k + 1 < truth.length; k++) {
      const a = truth[k]!,
        b = truth[k + 1]!,
        dx = b.x - a.x,
        dy = b.y - a.y,
        l2 = dx * dx + dy * dy || 1;
      const t = Math.min(1, Math.max(0, ((f[i]! - a.x) * dx + (f[i + 1]! - a.y) * dy) / l2));
      best = Math.min(best, Math.hypot(f[i]! - a.x - dx * t, f[i + 1]! - a.y - dy * t));
    }
    sum += best;
    max = Math.max(max, best);
  }
  return { mean: sum / (f.length / 3), max };
}

export const sampleCurve = (f: (t: number) => Point, n: number): Point[] => Array.from({ length: n + 1 }, (_, i) => f(i / n));
