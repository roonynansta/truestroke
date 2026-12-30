import type { Point } from '../types';
import type { Path, PathNode } from '../stroke/bezier';
import { node } from '../stroke/bezier';

/** A closed form with straight sides. */
export const polygon = (points: readonly (readonly [number, number])[]): Path => ({ nodes: points.map(([x, y]) => node(x, y, 1, true)), closed: true });

/** The part of a convex form where `side` is above zero. */
export function keep(p: Path, side: (x: number, y: number) => number): Path {
  const out: [number, number][] = [];
  p.nodes.forEach((a, i) => {
    const b = p.nodes[(i + 1) % p.nodes.length]!,
      da = side(a.x, a.y),
      db = side(b.x, b.y);
    if (da >= 0) out.push([a.x, a.y]);
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);
      out.push([a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t]);
    }
  });
  return polygon(out);
}

/** Rays from a point out to `r`, each as wide as the gap after it. */
export function rays(c: Point, r: number, count: number, turn = 0): Path[] {
  const step = (Math.PI * 2) / count;
  return Array.from({ length: count }, (_, i) => {
    const a = i * step + turn,
      b = a + step / 2;
    return polygon([
      [c.x, c.y],
      [c.x + Math.cos(a) * r, c.y + Math.sin(a) * r],
      [c.x + Math.cos(b) * r, c.y + Math.sin(b) * r],
    ]);
  });
}

export function star(c: Point, r: number, points = 5, inner = 0.45, turn = -Math.PI / 2): Path {
  return polygon(
    Array.from({ length: points * 2 }, (_, i) => {
      const a = turn + (i * Math.PI) / points,
        q = i % 2 ? r * inner : r;
      return [c.x + Math.cos(a) * q, c.y + Math.sin(a) * q] as const;
    }),
  );
}

const curveTo = (x: number, y: number, inX: number, inY: number, outX: number, outY: number, corner = true): PathNode => ({
  x,
  y,
  w: 1,
  inX,
  inY,
  outX,
  outY,
  corner,
});

/** A shield with a pointed foot, filling the box. */
export function shield(x: number, y: number, w: number, h: number): Path {
  const m = x + w / 2;
  return {
    closed: true,
    nodes: [
      curveTo(m, y, -w * 0.16, h * 0.07, w * 0.16, h * 0.07),
      curveTo(x + w, y + h * 0.08, -w * 0.2, h * 0.03, 0, 0),
      curveTo(x + w, y + h * 0.5, 0, -h * 0.1, 0, h * 0.26),
      curveTo(m, y + h, w * 0.22, -h * 0.1, -w * 0.22, -h * 0.1),
      curveTo(x, y + h * 0.5, 0, h * 0.26, 0, -h * 0.1),
      curveTo(x, y + h * 0.08, 0, 0, w * 0.2, h * 0.03),
    ],
  };
}

/** A box with rounded corners. */
export function rounded(x: number, y: number, w: number, h: number, r: number): Path {
  const k = r * 0.5523;
  return {
    closed: true,
    nodes: [
      curveTo(x + r, y, -k, 0, 0, 0, false),
      curveTo(x + w - r, y, 0, 0, k, 0, false),
      curveTo(x + w, y + r, 0, -k, 0, 0, false),
      curveTo(x + w, y + h - r, 0, 0, 0, k, false),
      curveTo(x + w - r, y + h, k, 0, 0, 0, false),
      curveTo(x + r, y + h, 0, 0, -k, 0, false),
      curveTo(x, y + h - r, 0, k, 0, 0, false),
      curveTo(x, y + r, 0, 0, 0, -k, false),
    ],
  };
}

/** A banner: the front, and the two folded tails that go behind it. */
export function ribbon(x: number, y: number, w: number, h: number): { front: Path; tails: Path[] } {
  const t = h * 0.75,
    d = h * 0.28;
  const tail = (s: 1 | -1, ex: number): Path =>
    polygon([
      [ex - s * t * 0.55, y + d],
      [ex + s * t, y + d],
      [ex + s * t * 0.62, y + d + h / 2],
      [ex + s * t, y + d + h],
      [ex - s * t * 0.55, y + d + h],
    ]);
  return {
    front: polygon([
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ]),
    tails: [tail(-1, x), tail(1, x + w)],
  };
}

/** A flash of lightning from top to bottom, `w` wide where it kinks. */
export function bolt(x: number, h: number, w: number): Path {
  return polygon([
    [x + w * 1.1, -h * 0.02],
    [x - w * 0.55, h * 0.54],
    [x + w * 0.1, h * 0.5],
    [x - w * 1.1, h * 1.02],
    [x + w * 0.62, h * 0.42],
    [x - w * 0.02, h * 0.46],
    [x + w * 1.5, -h * 0.02],
  ]);
}

/** A thick arrow that points right. */
export function arrow(x: number, y: number, w: number, h: number): Path {
  const neck = x + w * 0.55;
  return polygon([
    [x, y + h * 0.28],
    [neck, y + h * 0.28],
    [neck, y],
    [x + w, y + h / 2],
    [neck, y + h],
    [neck, y + h * 0.72],
    [x, y + h * 0.72],
  ]);
}
