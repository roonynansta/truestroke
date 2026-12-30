import { describe, expect, it } from 'vitest';
import { DEFAULT_EXTRACT, extractDrawing, findGaps, joinGaps, flatOf, refineDefaultsFor, refineLine, type Raster, type RawStroke } from '@truestroke/core';

type Line = [ax: number, ay: number, bx: number, by: number];
const W = 640,
  H = 420;

/** Pen lines three pixels wide on plain paper. */
function draw(lines: Line[], rings: [x: number, y: number, r: number][] = [], pen = 60): Raster {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const put = (x: number, y: number, d: number) => {
    const v = 250 - Math.min(1, Math.max(0, 2.1 - d)) * (250 - pen),
      i = (y * W + x) * 4;
    if (v < data[i]!) data[i] = data[i + 1] = data[i + 2] = v;
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      put(x, y, 9);
      for (const [cx, cy, r] of rings) put(x, y, Math.abs(Math.hypot(x - cx, y - cy) - r));
    }
  for (const [ax, ay, bx, by] of lines) {
    const dx = bx - ax,
      dy = by - ay,
      l2 = dx * dx + dy * dy || 1;
    for (let y = Math.max(0, Math.min(ay, by) - 4); y < Math.min(H, Math.max(ay, by) + 5); y++)
      for (let x = Math.max(0, Math.min(ax, bx) - 4); x < Math.min(W, Math.max(ax, bx) + 5); x++) {
        const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2));
        put(x, y, Math.hypot(x - ax - dx * t, y - ay - dy * t));
      }
  }
  return { width: W, height: H, data };
}
/** A frame, so that every page has a drawing whose pen sets the measure. */
const FRAME: Line[] = [
  [30, 30, 610, 30],
  [610, 30, 610, 390],
  [610, 390, 30, 390],
  [30, 390, 30, 30],
];
/** The traced lines within the frame, as points. */
const inside = (r: Raster) =>
  extractDrawing(r, DEFAULT_EXTRACT)
    .objects.flatMap((o) => o.raw ?? [])
    .filter((o) => o.points.every((v, i) => i % 3 === 2 || (v > 45 && v < (i % 3 ? 375 : 595))));
const middle = (p: ArrayLike<number>, k: 0 | 1) => {
  let s = 0;
  for (let i = k; i < p.length; i += 3) s += p[i]!;
  return (s * 3) / p.length;
};

describe('small marks that belong to the drawing', () => {
  it('keeps every dash of a dashed line, apart and in place', () => {
    const dashes = Array.from({ length: 16 }, (_, i): Line => [100 + i * 28, 200, 112 + i * 28, 200]);
    const found = inside(draw([...FRAME, ...dashes]));
    expect(found).toHaveLength(16);
    const x = found.map((o) => middle(o.points, 0)).sort((a, b) => a - b);
    x.forEach((v, i) => expect(Math.abs(v - (106 + i * 28))).toBeLessThan(3));
  });

  it('keeps the dots of a dotted line', () => {
    const dots = Array.from({ length: 22 }, (_, i): Line => [90 + i * 20, 150 + i * 5, 92 + i * 20, 150 + i * 5]);
    expect(inside(draw([...FRAME, ...dots])).length).toBeGreaterThanOrEqual(20);
  });

  it('still drops stray specks, dark or not, that stand alone', () => {
    const page = draw(FRAME);
    for (const [x, y] of [
      [150, 120],
      [420, 90],
      [300, 310],
      [520, 250],
      [220, 180],
    ] as const)
      for (const k of [0, 1, W, W + 1]) page.data.fill(40, (y * W + x + k) * 4, (y * W + x + k) * 4 + 3);
    expect(inside(page)).toHaveLength(0);
  });

  it('keeps the barbs of an arrow and both arms of a cross', () => {
    const found = inside(draw([...FRAME, [100, 200, 300, 200], [300, 200, 288, 191], [300, 200, 288, 209], [440, 180, 464, 204], [464, 180, 440, 204]]));
    const near = (x: number, y: number) =>
      Math.min(...found.flatMap((o) => Array.from({ length: o.points.length / 3 }, (_, i) => Math.hypot(o.points[i * 3]! - x, o.points[i * 3 + 1]! - y))));
    for (const [x, y] of [
      [289, 192],
      [289, 208],
      [442, 182],
      [462, 202],
      [462, 182],
      [442, 202],
    ] as const)
      expect(near(x, y)).toBeLessThan(4);
  });

  it('keeps the eye of a small letter open', () => {
    const [o] = inside(draw(FRAME, [[300, 200, 6]]));
    expect(o).toBeDefined();
    const far = Math.max(
      ...Array.from({ length: o!.points.length / 3 }, (_, i) => Math.abs(Math.hypot(o!.points[i * 3]! - 300, o!.points[i * 3 + 1]! - 200) - 6)),
    );
    expect(o!.closed).toBe(true);
    expect(far).toBeLessThan(2);
  });
});

describe('gaps between small marks', () => {
  const line = (id: string, ax: number, ay: number, bx: number, by: number): RawStroke => {
    const n = 12;
    return {
      id,
      closed: false,
      points: Array.from(
        { length: n * 3 },
        (_, k) => [ax + ((bx - ax) * Math.floor(k / 3)) / (n - 1), ay + ((by - ay) * Math.floor(k / 3)) / (n - 1), 3][k % 3]!,
      ),
    };
  };
  const blank = { width: 400, height: 200, data: new Uint8Array(80000) };
  const joined = (s: RawStroke[]) => joinGaps(s, findGaps(s, blank, 40), 40, 60).joined;

  it('does not tie short marks together over blank paper', () => {
    expect(joined([line('a', 100, 100, 118, 100), line('b', 132, 100, 150, 100)])).toBe(0);
    expect(joined([line('a', 20, 100, 300, 100), line('b', 312, 100, 322, 100)])).toBe(0);
  });
  it('still closes a small break in a long line', () => {
    expect(joined([line('a', 20, 100, 180, 100), line('b', 192, 100, 380, 100)])).toBe(1);
  });
});

describe('refining small handwriting', () => {
  it('keeps a small wave a wave', () => {
    const points: number[] = [];
    for (let i = 0; i <= 120; i++) points.push(100 + i * 0.6, 100 + 5 * Math.sin((i / 120) * Math.PI * 8), 2);
    const { path } = refineLine({ closed: false, points }, refineDefaultsFor(640, 420), 1);
    const y = flatOf(path).filter((_, i) => i % 2);
    const up = Math.max(...y.map((v) => Math.abs(v - 100)));
    expect(up).toBeGreaterThan(3.4);
  });
});

describe('lines ruled by hand', () => {
  const words = (y: number): Line[] =>
    [120, 260, 400].flatMap((x): Line[] => [
      [x, y, x, y + 20],
      [x, y + 10, x + 14, y + 10],
      [x + 14, y, x + 14, y + 20],
    ]);
  it('stay when a table is taken for ruled paper', () => {
    // A form with six lines of its own, about evenly far apart, as a hand rules them.
    const at = [60, 112, 171, 218, 279, 330];
    const page = draw([...at.flatMap((y): Line[] => [[20, y, 620, y + 3]]), ...at.slice(0, 5).flatMap((y) => words(y + 18))]);
    const { objects, stats } = extractDrawing(page, { ...DEFAULT_EXTRACT, printed: 'auto' });
    expect(stats.printedLines).toBe(0);
    expect(objects.flatMap((o) => o.raw ?? []).filter((r) => Math.abs(r.points[0]! - r.points[r.points.length - 3]!) > 400)).toHaveLength(6);
  });
});

describe('where the printing stops', () => {
  /** Pale rules that end at `end(k)`, and a pen drawing of two circles, one of them far to the right. */
  const ruled = (end: (k: number) => number) => {
    const page = draw(
      [],
      [
        [160, 210, 60],
        [520, 210, 60],
      ],
    );
    for (let k = 0; k < 17; k++)
      for (let x = 0; x < end(k); x++)
        for (const y of [20 + k * 24, 21 + k * 24]) {
          const i = (y * W + x) * 4;
          for (let c = 0; c < 3; c++) page.data[i + c] = Math.min(page.data[i + c]!, 205);
        }
    return extractDrawing(page, DEFAULT_EXTRACT);
  };
  const right = (o: ReturnType<typeof ruled>) => o.objects.flatMap((q) => q.raw ?? []).filter((r) => r.points[0]! > 440).length;

  it('keeps the drawing past rules that fade away one here, one there', () => {
    const o = ruled((k) => 330 + ((k * 53) % 90));
    expect(o.stats.printedLines).toBeGreaterThan(10);
    expect(right(o)).toBeGreaterThan(0);
  });
});
