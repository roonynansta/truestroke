import { describe, expect, it } from 'vitest';
import { tidyEnds } from '@truestroke/core';

/** A line of points two pixels apart, four pixels thick. */
const line = (x0: number, y0: number, x1: number, y1: number, bend = 0) => {
  const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 2)),
    points: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    points.push(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + bend * 4 * t * (1 - t), 4);
  }
  return { points, closed: false };
};
const tidy = (list: { points: number[]; closed: boolean }[]) => tidyEnds(list, { reach: 34, tail: 60 });
const last = (p: number[]) => p.slice(-3, -1);

describe('line ends', () => {
  it('lead on to the line they were heading for', () => {
    const { lines, led } = tidy([line(0, 100, 180, 100), line(200, 0, 200, 200)]);
    expect(led).toBe(1);
    expect(last(lines[0]!.points)[0]).toBeCloseTo(200, 0);
  });
  it('lose a tail beyond a crossing', () => {
    const { lines, trimmed } = tidy([line(0, 100, 220, 100), line(200, 0, 200, 200)]);
    expect(trimmed).toBe(1);
    expect(last(lines[0]!.points)[0]).toBeCloseTo(200, 0);
  });
  it('stay where they are when two lines stop side by side, like whiskers', () => {
    const { lines, led } = tidy([line(400, 60, 100, 100, -20), line(390, 170, 102, 124, -15)]);
    expect(led).toBe(0);
    expect(last(lines[0]!.points)).toEqual([100, 100]);
  });
  it('never turn aside to a line they run past', () => {
    // It stops beside a wall, running nearly along it.
    const { lines } = tidy([line(150, 0, 178, 160), line(200, -100, 200, 400)]);
    const [x, y] = last(lines[0]!.points) as [number, number];
    // Either untouched, or straight on.
    expect(Math.abs((x - 150) / (y || 1) - 28 / 160)).toBeLessThan(0.03);
  });
  it('lose a small hook where the ink of two lines runs together, and keep a real corner', () => {
    const turned = (leg: number) => {
      const a = line(0, 100, 190, 100).points,
        b = line(190, 100, 190 + leg * 0.2, 100 + leg).points;
      return [...a, ...b.slice(3)];
    };
    const wall = line(196, 0, 196, 200),
      hook = tidy([{ points: turned(9), closed: false }, wall]).lines[0]!.points;
    expect(Math.abs(last(hook)[1]! - 100)).toBeLessThan(1);
    const floor = line(0, 130, 400, 130),
      corner = tidy([{ points: turned(30), closed: false }, floor]).lines[0]!.points;
    expect(last(corner)[0]).toBeGreaterThan(190);
    expect(last(corner)[1]).toBeCloseTo(130, 0);
  });
  it('close a shape that almost closes', () => {
    const p: number[] = [];
    for (let a = 0; a <= 348; a += 3) p.push(200 + 100 * Math.cos((a * Math.PI) / 180), 200 + 100 * Math.sin((a * Math.PI) / 180), 4);
    expect(tidy([{ points: p, closed: false }]).closed).toBe(1);
  });
});
