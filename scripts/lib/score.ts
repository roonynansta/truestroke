/** How many of the true lines were found, and how much was invented. */
import type { Point, VectorObject } from '@truestroke/core';
import { flatOf } from '@truestroke/core';
import type { Rendered } from './render';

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
/** Points along the centre of every stroke, about two pixels apart. */
export const dots = (objects: VectorObject[]): Point[] =>
  objects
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
export interface Score {
  /** Share of the true lines that were found. */
  recall: number;
  /** Share of what was found that is truly there. */
  precision: number;
  f: number;
  strokes: number;
}
export function truthPoints(r: Rendered): Point[] {
  return r.truth
    .filter((t) => !t.fill)
    .flatMap((t) => {
      let l = 0;
      const s = t.points.map((p, i) => (l += i ? Math.hypot(p.x - t.points[i - 1]!.x, p.y - t.points[i - 1]!.y) : 0));
      return t.points.filter((_, i) => i % 2 === 0 && Math.abs(s[i]! - l / 2) >= t.gap / 2);
    });
}
export function scorePoints(r: Rendered, found: Point[], reach = 3.5): Omit<Score, 'strokes'> {
  const truth = truthPoints(r),
    all = r.truth.flatMap((t) => t.points);
  if (!found.length) return { recall: 0, precision: truth.length ? 0 : 1, f: 0 };
  const recall = truth.length ? truth.filter(near(found, reach)).length / truth.length : 1,
    precision = all.length ? found.filter(near(all, reach)).length / found.length : 0;
  return { recall, precision, f: (2 * recall * precision) / (recall + precision || 1) };
}
export const score = (r: Rendered, objects: VectorObject[]): Score => ({ ...scorePoints(r, dots(objects)), strokes: objects.length });
