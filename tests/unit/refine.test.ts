import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REFINE,
  findCorners,
  findGaps,
  fitPath,
  flattenPath,
  gapScore,
  insertNode,
  joinGaps,
  removeNode,
  refineLine,
  resample,
  simplifyRdp,
  smoothVar,
} from '@truestroke/core';
import type { Point, RawStroke, RefineParams } from '@truestroke/core';
import { errorTo, rawFrom, sampleCurve } from '../helpers';

const P = (p: Partial<RefineParams> = {}): RefineParams => ({ ...DEFAULT_REFINE, ...p });
/** A head: narrow chin, one fuller cheek. Not a circle on purpose. */
const head = (t: number): Point => {
  const a = t * 2 * Math.PI,
    r = 200 * (1 + 0.1 * Math.cos(a - 0.4) - 0.09 * Math.sin(2 * a + 0.3) + 0.05 * Math.cos(3 * a));
  return { x: 300 + r * Math.cos(a), y: 300 + r * 1.15 * Math.sin(a) };
};
const wave = (t: number): Point => ({ x: 50 + 700 * t, y: 300 + 90 * Math.sin(t * 7) });
const area = (f: number[]) => {
  let a = 0;
  for (let i = 0; i < f.length; i += 3) {
    const j = (i + 3) % f.length;
    a += f[i]! * f[j + 1]! - f[j]! * f[i + 1]!;
  }
  return Math.abs(a / 2);
};

describe('curve tools', () => {
  it('resampling keeps ends, length and widths', () => {
    const s = resample([0, 0, 2, 30, 40, 4, 30, 90, 6], false, 5);
    expect(s.n).toBe(21);
    expect([s.x[0], s.y[0], s.w[0]]).toEqual([0, 0, 2]);
    expect(s.y[20]).toBeCloseTo(90);
    expect(s.w[10]).toBeCloseTo(4);
    expect(s.step).toBeCloseTo(5);
  });
  it('smoothing leaves straight lines and end points exactly in place', () => {
    const v = Float64Array.from({ length: 50 }, (_, i) => 3 * i + 1);
    smoothVar(v, 6, false).forEach((q, i) => expect(q).toBeCloseTo(v[i]!, 6));
  });
  it('RDP keeps corners and drops points on straight runs', () => {
    expect(simplifyRdp([0, 0, 1, 5, 0.1, 1, 10, 0, 1, 10, 5, 1, 10, 10, 1], 0.5)).toEqual([0, 0, 1, 10, 0, 1, 10, 10, 1]);
  });
  it('Bezier fitting stays inside its tolerance with few points', () => {
    const r = rawFrom(wave, 700),
      path = fitPath(resample(r.points, false, 1.2), [], 0.6);
    expect(errorTo(path, sampleCurve(wave, 2000)).max).toBeLessThan(0.75);
    expect(path.nodes.length).toBeLessThan(16);
  });
  it('adding a point does not move the curve; removing it nearly restores it', () => {
    const path = fitPath(resample(rawFrom(wave, 700).points, false, 1.2), [], 0.6),
      more = insertNode(path, 1, 0.4);
    expect(more.nodes).toHaveLength(path.nodes.length + 1);
    const f = flattenPath(path, 0.02),
      truth = Array.from({ length: f.length / 3 }, (_, i) => ({ x: f[i * 3]!, y: f[i * 3 + 1]! }));
    expect(errorTo(more, truth).max).toBeLessThan(0.05);
    expect(errorTo(removeNode(more, 2), truth).max).toBeLessThan(3);
  });
});

describe('corner detection', () => {
  const corners = (f: (t: number) => Point, n: number, amp = 0, closed = false) =>
    findCorners(resample(rawFrom(f, n, closed, amp).points, closed, 1.2), 9, 0.6);
  const square = (t: number): Point => {
    const q = (t % 1) * 4,
      k = Math.floor(q),
      u = (q - k) * 200;
    return [
      { x: 100 + u, y: 100 },
      { x: 300, y: 100 + u },
      { x: 300 - u, y: 300 },
      { x: 100, y: 300 - u },
    ][k]!;
  };
  it('finds the four corners of a square, clean or shaky', () => {
    expect(corners(square, 800, 0, true)).toHaveLength(4);
    expect(corners(square, 800, 0.8, true)).toHaveLength(4);
  });
  it('finds none on circles, waves or shaky lines', () => {
    expect(corners((t) => ({ x: 200 + 60 * Math.cos(t * 6.2832), y: 200 + 60 * Math.sin(t * 6.2832) }), 380, 0, true)).toHaveLength(0);
    expect(corners(wave, 700)).toHaveLength(0);
    expect(corners(wave, 700, 1)).toHaveLength(0);
  });
});

describe('shape-preserving refinement', () => {
  const truth = sampleCurve(head, 1500);
  const shaky = rawFrom(head, 1300, true, 2);
  it('removes tremor and lands closer to the intended line than the drawing did', () => {
    const before = errorTo(shaky, truth).mean,
      { path, metrics } = refineLine(shaky, P(), 1),
      after = errorTo(path, truth).mean;
    expect(after).toBeLessThan(before * 0.5);
    expect(metrics.roughness).toBeLessThan(0.1);
    expect(metrics.similarity).toBeGreaterThan(0.95);
  });
  it('correction strength has a steady, measurable effect', () => {
    const r = [0, 25, 50, 75, 100].map((strength) => refineLine(shaky, P({ strength }), 1).metrics);
    for (let i = 1; i < r.length; i++) {
      expect(r[i]!.roughness).toBeLessThanOrEqual(r[i - 1]!.roughness + 1e-6);
      expect(r[i]!.meanDisplacement).toBeGreaterThanOrEqual(r[i - 1]!.meanDisplacement - 0.05);
    }
    expect(r[1]!.meanDisplacement).toBeLessThan(r[3]!.meanDisplacement);
  });
  it('keeps deliberate asymmetry even at full strength: the head never becomes a circle', () => {
    const { path, metrics } = refineLine(shaky, P({ strength: 100, detail: 0, smoothness: 100 }), 1),
      f = flattenPath(path),
      even = resample(f, true, 2);
    const radii = (q: Point[]) => {
      const cx = q.reduce((s, p) => s + p.x, 0) / q.length,
        cy = q.reduce((s, p) => s + p.y, 0) / q.length,
        r = q.map((p) => Math.hypot(p.x - cx, p.y - cy));
      return Math.max(...r) / Math.min(...r);
    };
    const ring = resample(
        truth.flatMap((p) => [p.x, p.y, 1]),
        true,
        2,
      ),
      want = radii(Array.from(ring.x, (x, i) => ({ x, y: ring.y[i]! }))),
      got = radii(Array.from(even.x, (x, i) => ({ x, y: even.y[i]! })));
    expect(want).toBeGreaterThan(1.3);
    expect(Math.abs(got - want) / want).toBeLessThan(0.05);
    expect(metrics.areaChange).toBeLessThanOrEqual(0.03);
    expect(metrics.boundsChange).toBeLessThanOrEqual(0.03);
    expect(Math.abs(area(f) - area(truth.flatMap((p) => [p.x, p.y, 0]))) / area(f)).toBeLessThan(0.03);
  });
  it.each([0.5, 1, 3, 6])('never moves a point further than the limit of %s px', (maxDisplacement) => {
    expect(refineLine(rawFrom(wave, 800, false, 5), P({ strength: 100, maxDisplacement }), 1).metrics.maxDisplacement).toBeLessThanOrEqual(
      maxDisplacement + 1e-6,
    );
  });
  it('keeps sharp corners sharp and in place', () => {
    const zig = (t: number): Point => {
      const q = Math.min(2.9999, t * 3),
        k = Math.floor(q),
        u = q - k;
      return { x: 100 + (k + u) * 150, y: k % 2 ? 100 + 160 * u : 260 - 160 * u };
    };
    const { path, metrics } = refineLine(rawFrom(zig, 660, false, 0.8), P({ strength: 80 }), 1);
    expect(metrics.cornersBefore).toBe(2);
    expect(metrics.cornersAfter).toBe(2);
    const sharp = path.nodes.filter((n) => n.corner);
    expect(sharp).toHaveLength(2);
    expect(Math.hypot(sharp[0]!.x - 250, sharp[0]!.y - 100)).toBeLessThan(4);
  });
  it('keeps a small deliberate bump that a plain blur would erase', () => {
    const bump = (t: number): Point => ({ x: 50 + 700 * t, y: 300 - 14 * Math.exp(-(((t - 0.5) * 700) ** 2) / (2 * 13 ** 2)) });
    const top = (p: Partial<RefineParams>) => {
      const f = flattenPath(refineLine(rawFrom(bump, 700, false, 0.8), P(p), 1).path);
      let y = 1e9;
      for (let i = 1; i < f.length; i += 3) y = Math.min(y, f[i]!);
      return 300 - y;
    };
    expect(top({ strength: 60, detail: 90 })).toBeGreaterThan(12);
    expect(top({ strength: 60, detail: 90 })).toBeGreaterThan(top({ strength: 100, detail: 0, smoothness: 100, maxDisplacement: 20 }));
  });
  it('leaves an already clean curve essentially untouched', () => {
    expect(errorTo(refineLine(rawFrom(head, 1300, true), P(), 1).path, truth).max).toBeLessThan(1.6);
  });
  it('uses fewer points as simplification rises', () => {
    const n = [0, 50, 100].map((simplify) => refineLine(shaky, P({ simplify }), 1).path.nodes.length);
    expect(n[0]).toBeGreaterThan(n[1]!);
    expect(n[1]).toBeGreaterThanOrEqual(n[2]!);
    expect(n[2]).toBeLessThan(40);
  });
  it('preserves thickness changes, evens them out, or makes them uniform on request', () => {
    const r = rawFrom(wave, 700);
    for (let i = 2; i < r.points.length; i += 3) r.points[i] = 2 + 8 * Math.sin((i / r.points.length) * Math.PI);
    const span = (p: Partial<RefineParams>) => {
      const w = refineLine(r, P(p), 1).path.nodes.map((n) => n.w);
      return Math.max(...w) - Math.min(...w);
    };
    expect(span({ widthConsistency: 0 })).toBeGreaterThan(6.5);
    expect(span({ widthConsistency: 80 })).toBeLessThan(3);
    expect(span({ widthMode: 'uniform', uniformWidth: 5 })).toBe(0);
  });
  it('gives the same shape at any resolution', () => {
    const big = { closed: true, points: shaky.points.map((v) => v * 2) };
    const a = refineLine(shaky, P(), 1).metrics,
      b = refineLine(big, P({ maxDisplacement: DEFAULT_REFINE.maxDisplacement * 2 }), 2).metrics;
    expect(Math.abs(b.meanDisplacement / 2 - a.meanDisplacement)).toBeLessThan(0.15);
  });
});

describe('gap reconstruction', () => {
  const blank = { width: 400, height: 200, data: new Uint8Array(80_000) };
  const line = (id: string, x0: number, y0: number, x1: number, y1: number, w = 4): RawStroke => ({
    id,
    closed: false,
    points: Array.from({ length: 41 }, (_, i) => [x0 + ((x1 - x0) * i) / 40, y0 + ((y1 - y0) * i) / 40, w]).flat(),
  });
  const join = (s: RawStroke[], max = 22, sens = 60, ink = blank) => joinGaps(s, findGaps(s, ink, 60), max, sens);
  it('closes a small accidental gap in one line', () => {
    const r = join([line('a', 20, 100, 150, 100), line('b', 160, 100, 300, 100)]);
    expect(r.joined).toBe(1);
    expect(r.strokes).toHaveLength(1);
    expect(r.strokes[0]!.sources.sort()).toEqual(['a', 'b']);
  });
  it('leaves a wide, intentional gap open', () => {
    expect(join([line('a', 20, 100, 140, 100), line('b', 185, 100, 300, 100)]).joined).toBe(0);
  });
  it('does not join lines that point different ways, run side by side or differ in weight', () => {
    expect(join([line('a', 20, 100, 150, 100), line('b', 158, 104, 158, 190)]).joined).toBe(0);
    expect(join([line('a', 20, 100, 150, 100), line('b', 20, 108, 150, 108)]).joined).toBe(0);
    expect(join([line('a', 20, 100, 150, 100, 2), line('b', 162, 100, 300, 100, 14)]).joined).toBe(0);
  });
  it('faint ink across the break counts as evidence', () => {
    const ink = { ...blank, data: blank.data.slice() };
    for (let y = 98; y < 103; y++) for (let x = 140; x < 190; x++) ink.data[y * 400 + x] = 40;
    const s = [line('a', 20, 100, 150, 100), line('b', 178, 100, 300, 100)];
    const bare = findGaps(s, blank, 60)[0]!,
      inked = findGaps(s, ink, 60)[0]!;
    expect(gapScore(inked, 40)).toBeGreaterThan(gapScore(bare, 40) + 0.2);
  });
  it('sensitivity 0 joins nothing without strong evidence', () => {
    expect(join([line('a', 20, 100, 150, 100), line('b', 164, 100, 300, 100)], 22, 0).joined).toBe(0);
  });
  it('closes a loop onto itself', () => {
    const s = rawFrom((t) => ({ x: 200 + 60 * Math.cos(0.1 + t * 6.08), y: 100 + 60 * Math.sin(0.1 + t * 6.08) }), 360);
    const r = join([{ id: 'o', ...s }]);
    expect(r.joined).toBe(1);
    expect(r.strokes[0]!.closed).toBe(true);
  });
});
