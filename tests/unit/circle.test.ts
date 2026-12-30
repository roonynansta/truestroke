import { describe, expect, it } from 'vitest';
import { DEFAULT_REFINE, flattenPath, refineDrawing, refineLine, refineObject, createObject } from '@truestroke/core';
import type { Path, Point, RawPath, RefineParams, VectorObject } from '@truestroke/core';
import { rawFrom } from '../helpers';

const P = (p: Partial<RefineParams> = {}): RefineParams => ({ ...DEFAULT_REFINE, ...p });
const TAU = Math.PI * 2;
/** How far a path is from any true circle, as a part of its radius. */
const off = (path: Path): number => {
  const f = flattenPath(path),
    n = f.length / 3,
    best = { d: Infinity };
  // The middle of a circle is where the perpendiculars of two chords cross.
  const at = (i: number) => ({ x: f[i * 3]!, y: f[i * 3 + 1]! }),
    [a, b, c] = [at(0), at(Math.floor(n / 3)), at(Math.floor((2 * n) / 3))],
    d = 2 * (a!.x * (b!.y - c!.y) + b!.x * (c!.y - a!.y) + c!.x * (a!.y - b!.y)),
    q = [a!, b!, c!].map((p) => p.x * p.x + p.y * p.y),
    x = (q[0]! * (b!.y - c!.y) + q[1]! * (c!.y - a!.y) + q[2]! * (a!.y - b!.y)) / d,
    y = (q[0]! * (c!.x - b!.x) + q[1]! * (a!.x - c!.x) + q[2]! * (b!.x - a!.x)) / d,
    r = Math.hypot(a!.x - x, a!.y - y);
  best.d = 0;
  for (let i = 0; i < n; i++) best.d = Math.max(best.d, Math.abs(Math.hypot(at(i).x - x, at(i).y - y) - r) / r);
  return best.d;
};
/** What a hand makes of a circle: a little wide, a little flat somewhere, a shake all along. */
const byHand =
  (r: number, from = 0, to = TAU) =>
  (t: number): Point => {
    const a = from + (to - from) * t,
      q = r * (1 + 0.04 * Math.cos(2 * a + 0.7) + 0.015 * Math.cos(3 * a) + 0.01 * Math.sin(5 * a));
    return { x: 400 + q * Math.cos(a), y: 400 + q * Math.sin(a) };
  };
const polygon =
  (n: number, r: number) =>
  (t: number): Point => {
    const q = (t % 1) * n,
      k = Math.floor(q),
      u = q - k,
      at = (i: number) => ({ x: 400 + r * Math.cos((i * TAU) / n), y: 400 + r * Math.sin((i * TAU) / n) });
    return { x: at(k).x + (at(k + 1).x - at(k).x) * u, y: at(k).y + (at(k + 1).y - at(k).y) * u };
  };
const line = (id: string, raw: RawPath): VectorObject => ({ ...createObject({ kind: 'stroke', paths: [], raw: [raw] }), id, sources: [id] });

describe('circles', () => {
  it.each([40, 120, 300])('a circle drawn by hand, %s px in radius, comes out truly round', (r) => {
    const { path, metrics } = refineLine(rawFrom(byHand(r), Math.round(r * 4), true, 1), P(), 1);
    expect(path.closed).toBe(true);
    expect(path.nodes).toHaveLength(4);
    expect(off(path)).toBeLessThan(0.001);
    expect(metrics.maxDisplacement).toBeLessThan(r * 0.09);
  });
  it('also when the ends do not quite meet, or run past each other', () => {
    for (const to of [TAU - 0.2, TAU + 0.35]) {
      const { path } = refineLine(rawFrom(byHand(120, 0, to), 480, false, 1), P(), 1);
      expect(path.closed).toBe(true);
      expect(off(path)).toBeLessThan(0.001);
    }
  });
  it('stays as drawn when that is what was asked for', () => {
    const raw = rawFrom(byHand(120), 480, true, 1);
    expect(off(refineLine(raw, P({ round: false }), 1).path)).toBeGreaterThan(0.03);
    expect(off(refineLine(raw, P({ strength: 0 }), 1).path)).toBeGreaterThan(0.03);
  });
  it.each<[string, (t: number) => Point, boolean]>([
    ['an egg', (t) => ({ x: 400 + 100 * Math.cos(t * TAU) * (1 + 0.12 * Math.sin(t * TAU)), y: 400 + 118 * Math.sin(t * TAU) }), true],
    ['an oval', (t) => ({ x: 400 + 130 * Math.cos(t * TAU), y: 400 + 100 * Math.sin(t * TAU) }), true],
    ['a stop sign', polygon(8, 150), true],
    ['a hexagon', polygon(6, 150), true],
    ['a square', polygon(4, 150), true],
    [
      'an apple with a dip',
      (t) => {
        const a = t * TAU + 0.6,
          r = 150 * (1 - 0.35 * Math.exp(-(((a - 1.5 * Math.PI) / 0.25) ** 2)));
        return { x: 400 + r * Math.cos(a), y: 400 + r * Math.sin(a) };
      },
      true,
    ],
    ['a letter o', byHand(7), true],
    ['a letter C', byHand(120, 0.7, TAU - 0.7), false],
    ['half a circle', byHand(120, 0, Math.PI), false],
  ])('%s keeps its shape', (_, shape, closed) => {
    const raw = rawFrom(shape, 480, closed, 0.5),
      a = refineLine(raw, P(), 1).path;
    expect(a).toEqual(refineLine(raw, P({ round: false }), 1).path);
  });

  /** A sun behind a slope: its line hooks where it meets the slope above, and stops short below. */
  const slope = rawFrom((t) => ({ x: 200 + 260 * t, y: 250 + 420 * t }), 330, false, 1);
  const sun = rawFrom(byHand(130, -2.9, 2.05), 420, false, 1);
  const scene = (more: Partial<RefineParams> = {}, lines = [line('slope', slope), line('sun', sun)]) => refineDrawing(lines, [], P(more), 1).objects;

  it('one that is partly hidden is round too, and ends on what hides it', () => {
    const [front, back] = scene().map((o) => o.paths[0]!);
    expect(back!.closed).toBe(false);
    expect(off(back!)).toBeLessThan(0.001);
    const [a, b] = [front!.nodes[0]!, front!.nodes[front!.nodes.length - 1]!];
    for (const n of [back!.nodes[0]!, back!.nodes[back!.nodes.length - 1]!])
      expect(Math.abs((n.x - a.x) * (b.y - a.y) - (n.y - a.y) * (b.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(1);
    expect(off(scene({ round: false })[1]!.paths[0]!)).toBeGreaterThan(0.02);
  });
  it('the same line with nothing in front of it is left open and as drawn', () => {
    const alone = [line('sun', sun)];
    expect(scene({}, alone)[0]!.paths).toEqual(scene({ round: false }, alone)[0]!.paths);
  });
  it('keeps the traced line, and refining it again on its own keeps it round', () => {
    const o = scene()[1]!;
    expect(o.raw).toHaveLength(1);
    const again = refineObject(o, P({ smoothness: 80 }), 1).object.paths[0]!;
    expect(off(again)).toBeLessThan(0.001);
    expect(again.nodes[0]!.x).toBeCloseTo(o.paths[0]!.nodes[0]!.x, 1);
    expect(off(refineObject(o, P({ strength: 0 }), 1).object.paths[0]!)).toBeGreaterThan(0.02);
  });
});

describe('half round, half angular', () => {
  const through = (...p: number[]) => {
    const at: Point[] = [];
    for (let i = 0; i < p.length; i += 2) at.push({ x: p[i]!, y: p[i + 1]! });
    const l = at.map((q, i) => Math.hypot(at[(i + 1) % at.length]!.x - q.x, at[(i + 1) % at.length]!.y - q.y)),
      all = l.reduce((s, v) => s + v, 0);
    return (t: number): Point => {
      let d = (t % 1) * all,
        i = 0;
      while (d > l[i]!) d -= l[i++]!;
      const a = at[i]!,
        b = at[(i + 1) % at.length]!;
      return { x: a.x + ((b.x - a.x) * d) / l[i]!, y: a.y + ((b.y - a.y) * d) / l[i]! };
    };
  };
  const corners = (raw: RawPath, p: Partial<RefineParams> = {}) => refineLine(raw, P(p), 1).path.nodes.filter((n) => n.corner).length;
  it('the bowls of a block letter B are round, its real corners stay', () => {
    const b = [0, 0, 104, 0, 126, 8, 146, 28, 150, 52, 142, 88, 120, 110, 150, 134, 158, 160, 156, 196, 136, 218, 112, 228, 0, 228],
      raw = rawFrom(through(...b.map((v) => v + 100)), 640, true, 0.5);
    expect(corners(raw)).toBe(3);
  });
  it('a stop sign keeps all its corners', () => {
    expect(corners(rawFrom(polygon(8, 150), 760, true, 0.5))).toBe(8);
  });
});
