import { describe, expect, it } from 'vitest';
import {
  components,
  distanceTransform,
  fillPinholes,
  groupLoops,
  loopArea,
  neighbourBits,
  pointInLoop,
  removeSpecks,
  skeletonize,
  traceContours,
  traceSkeleton,
} from '@truestroke/core';

const W = 120,
  H = 100;
const mask = (f: (x: number, y: number) => boolean) => {
  const m = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (f(x, y)) m[y * W + x] = 1;
  return m;
};
const ink = (m: Uint8Array) => ({ width: W, height: H, data: m.map((v) => v * 220) });
const seg = (x: number, y: number, ax: number, ay: number, bx: number, by: number) => {
  const dx = bx - ax,
    dy = by - ay,
    t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
};
const trace = (m: Uint8Array, joinCrossings = true) => {
  const d = distanceTransform(m, W, H);
  return traceSkeleton(skeletonize(m, W, H), d, ink(m), { spur: 1.2, joinCrossings, minLength: 4 });
};

describe('mask clean-up', () => {
  it('counts components and removes only the small ones', () => {
    const m = mask((x, y) => (Math.abs(y - 50) < 2 && x > 10 && x < 90) || (x === 20 && y === 20) || (x > 99 && x < 102 && y > 10 && y < 13));
    expect(components(m, W, H).count).toBe(3);
    expect(removeSpecks(m, ink(m), 10, 60)).toBe(2);
    expect(components(m, W, H).count).toBe(1);
  });
  it('fills pinholes but not real counters', () => {
    const m = mask((x, y) => {
      const r = Math.hypot(x - 50, y - 50);
      return r < 30 && r > 15 && !(x === 50 && y === 28);
    });
    fillPinholes(m, W, H, 5);
    expect(m[28 * W + 50]).toBe(1);
    expect(m[50 * W + 50]).toBe(0);
  });
  it('distance transform is exact against brute force', () => {
    const m = mask((x, y) => Math.hypot(x - 40, y - 40) < 18 || (x > 70 && y > 60));
    const d = distanceTransform(m, W, H);
    for (const [x, y] of [
      [40, 40],
      [48, 45],
      [90, 80],
      [119, 99],
      [71, 61],
    ] as const) {
      let best = Infinity;
      for (let j = -1; j <= H; j++)
        for (let i = -1; i <= W; i++) if (i < 0 || j < 0 || i >= W || j >= H || !m[j * W + i]) best = Math.min(best, Math.hypot(i - x, j - y));
      expect(d[y * W + x]).toBeCloseTo(best, 3);
    }
  });
});

describe('skeleton and tracing', () => {
  it('thins to single-pixel lines and never splits a region', () => {
    const m = mask((x, y) => seg(x, y, 15, 20, 100, 80) < 5),
      s = skeletonize(m, W, H);
    expect(components(s, W, H).count).toBe(1);
    let thick = 0;
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        if (s[i] && s[i + 1] && s[i + W] && s[i + W + 1]) thick++;
      }
    expect(thick).toBe(0);
    expect(neighbourBits(s, 50 * W + 60, W)).toBeGreaterThanOrEqual(0);
  });
  it('recovers one line with its position and width', () => {
    const { paths, stats } = trace(mask((x, y) => seg(x, y, 15, 50, 100, 50) < 4));
    expect(paths).toHaveLength(1);
    expect(stats.endpoints).toBe(2);
    expect(stats.junctions).toBe(0);
    const p = paths[0]!.points,
      mid = Math.floor(p.length / 6) * 3;
    expect(p[mid + 1]).toBeCloseTo(50, 0);
    expect(p[mid + 2]).toBeGreaterThan(6);
    expect(p[mid + 2]).toBeLessThan(8.5);
  });
  it('recognises closed loops', () => {
    const { paths } = trace(mask((x, y) => Math.abs(Math.hypot(x - 60, y - 50) - 30) < 2.5));
    expect(paths).toHaveLength(1);
    expect(paths[0]!.closed).toBe(true);
  });
  it('follows two crossing lines straight through the crossing', () => {
    const cross = mask((x, y) => seg(x, y, 10, 15, 110, 85) < 3 || seg(x, y, 10, 85, 110, 15) < 3);
    const { paths } = trace(cross);
    expect(paths).toHaveLength(2);
    for (const p of paths) {
      const q = p.points,
        n = q.length;
      expect(Math.abs(q[0]! - q[n - 3]!)).toBeGreaterThan(80);
      expect(Math.abs(q[1]! - q[n - 2]!)).toBeGreaterThan(55);
    }
    expect(trace(cross, false).paths.length).toBeGreaterThan(2);
  });
  it('keeps the branch of a T but trims thinning whiskers', () => {
    expect(trace(mask((x, y) => seg(x, y, 10, 40, 110, 40) < 3 || seg(x, y, 60, 40, 60, 90) < 3)).paths).toHaveLength(2);
    expect(trace(mask((x, y) => seg(x, y, 10, 40, 110, 40) < 5 || Math.hypot(x - 60, y - 35) < 4)).paths).toHaveLength(1);
  });
});

describe('outlines', () => {
  it('separates an outer edge from its hole at sub-pixel accuracy', () => {
    const f = new Uint8Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const r = Math.hypot(x - 60, y - 50);
        f[y * W + x] = 255 * Math.min(1, Math.max(0, 30.5 - r)) * Math.min(1, Math.max(0, r - 11.5));
      }
    const groups = groupLoops(traceContours(f, W, H, 128), 20);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(2);
    expect(Math.sqrt(loopArea(groups[0]![0]!) / Math.PI)).toBeCloseTo(30, 0);
    expect(Math.sqrt(-loopArea(groups[0]![1]!) / Math.PI)).toBeCloseTo(12, 0);
    expect(pointInLoop(groups[0]![0]!, 60, 50)).toBe(true);
    expect(pointInLoop(groups[0]![0]!, 5, 5)).toBe(false);
  });
});
