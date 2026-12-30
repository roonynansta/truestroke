import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TONE,
  NEUTRAL_TONE,
  boxBlur,
  correctTone,
  createRaster,
  despeckle,
  detectPaper,
  estimateBackground,
  fitRaster,
  forEachBackground,
  fullQuad,
  gaussianBlur,
  homography,
  isConvexQuad,
  otsu,
  project,
  rotateQuarter,
  straightenScan,
  toGray,
  warpQuad,
} from '@truestroke/core';
import type { Quad, Raster } from '@truestroke/core';

const paint = (r: Raster, f: (x: number, y: number) => [number, number, number]) => {
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) r.data.set([...f(x, y), 255], (y * r.width + x) * 4);
  return r;
};

describe('pixel operations', () => {
  it('box blur keeps a flat field flat and spreads an impulse evenly', () => {
    expect(boxBlur(new Float32Array(25).fill(7), 5, 5, 2).every((v) => Math.abs(v - 7) < 1e-4)).toBe(true);
    const spike = new Float32Array(81);
    spike[40] = 9;
    const b = boxBlur(spike, 9, 9, 1);
    expect(b[40]).toBeCloseTo(1);
    expect(b[30]).toBeCloseTo(1);
    expect(b[20]).toBeCloseTo(0);
  });
  it('gaussian blur preserves total ink', () => {
    const g = { width: 41, height: 41, data: new Uint8Array(41 * 41) };
    for (let i = 15; i < 26; i++) for (let j = 15; j < 26; j++) g.data[i * 41 + j] = 200;
    const sum = (d: Uint8Array) => d.reduce((a, b) => a + b, 0);
    expect(Math.abs(sum(gaussianBlur(g, 2).data) / sum(g.data) - 1)).toBeLessThan(0.02);
  });
  it('despeckle removes a lone pixel but keeps one-pixel hairlines', () => {
    const g = { width: 30, height: 30, data: new Uint8Array(900).fill(240) };
    g.data[5 * 30 + 5] = 0;
    for (let i = 3; i < 27; i++) {
      g.data[i * 30 + 20] = 60;
      g.data[25 * 30 + i] = 60;
      if (i < 16) g.data[(i + 8) * 30 + i] = 60;
    }
    const d = despeckle(g).data;
    expect(d[5 * 30 + 5]).toBe(240);
    expect(d[12 * 30 + 20]).toBe(60);
    expect(d[25 * 30 + 10]).toBe(60);
    expect(d[18 * 30 + 10]).toBe(60);
  });
  it('otsu separates two populations', () => {
    const h = new Uint32Array(256);
    h[40] = 500;
    h[200] = 900;
    const t = otsu(h);
    expect(t).toBeGreaterThanOrEqual(40);
    expect(t).toBeLessThan(200);
  });
  it('fitRaster only ever shrinks and keeps proportions', () => {
    const r = createRaster(400, 200, [1, 2, 3, 255]);
    expect(fitRaster(r, 500)).toBe(r);
    const s = fitRaster(r, 100);
    expect([s.width, s.height]).toEqual([100, 50]);
    expect([...s.data.slice(0, 4)]).toEqual([1, 2, 3, 255]);
  });
});

describe('geometry', () => {
  const quad: Quad = [
    { x: 20, y: 10 },
    { x: 180, y: 30 },
    { x: 170, y: 150 },
    { x: 10, y: 120 },
  ];
  it('homography maps corners onto corners and inverts cleanly', () => {
    const to = fullQuad(300, 200),
      h = homography(quad, to),
      back = homography(to, quad);
    quad.forEach((p, i) => {
      const q = project(h, p);
      expect(q.x).toBeCloseTo(to[i]!.x, 6);
      expect(q.y).toBeCloseTo(to[i]!.y, 6);
    });
    const p = { x: 77, y: 66 },
      r = project(back, project(h, p));
    expect(r.x).toBeCloseTo(77, 6);
    expect(r.y).toBeCloseTo(66, 6);
  });
  it('refuses corners that do not form a shape', () => {
    expect(isConvexQuad(quad)).toBe(true);
    expect(isConvexQuad([quad[0], quad[2], quad[1], quad[3]])).toBe(false);
    expect(() =>
      homography(
        [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 0, y: 0 },
        ],
        fullQuad(10, 10),
      ),
    ).toThrow();
  });
  it('four quarter turns give the picture back', () => {
    const r = paint(createRaster(5, 3), (x, y) => [x * 10, y * 20, 7]);
    let t = r;
    for (let i = 0; i < 4; i++) t = rotateQuarter(t, 1);
    expect([...t.data]).toEqual([...r.data]);
    expect(rotateQuarter(r, 1).width).toBe(3);
    expect([...rotateQuarter(r, 1).data.slice(0, 2)]).toEqual([0, 40]);
  });
  it('an identity warp changes nothing', () => {
    const r = paint(createRaster(40, 30), (x, y) => [x * 6, y * 8, 90]);
    const w = warpQuad(r, fullQuad(40, 30), 40, 30);
    expect(Math.max(...w.data.map((v, i) => Math.abs(v - r.data[i]!)))).toBeLessThanOrEqual(1);
  });
  it('straightening with no settings returns the photo itself', () => {
    const r = createRaster(20, 20, [9, 9, 9, 255]);
    expect(straightenScan(r, { quad: null, turns: 0, straighten: 0 }, 100)).toBe(r);
  });
});

describe('paper detection', () => {
  const inside = (q: Quad, x: number, y: number) =>
    q.every((a, i) => {
      const b = q[(i + 1) % 4]!;
      return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0;
    });
  it('finds a tilted sheet on a dark desk within 2% of its corners', () => {
    const q: Quad = [
      { x: 90, y: 60 },
      { x: 520, y: 40 },
      { x: 560, y: 430 },
      { x: 50, y: 400 },
    ];
    const found = detectPaper(paint(createRaster(640, 480), (x, y) => (inside(q, x, y) ? [235, 230, 215] : [70, 55, 45])));
    expect(found).not.toBeNull();
    found!.quad.forEach((p, i) => expect(Math.hypot(p.x - q[i]!.x, p.y - q[i]!.y)).toBeLessThan(16));
    expect(found!.confidence).toBeGreaterThan(0.5);
  });
  it('says so when there is no sheet to find', () => {
    expect(detectPaper(createRaster(300, 300, [240, 240, 240, 255]))).toBeNull();
    // A page that fills the picture, half in the shade of a wall.
    expect(detectPaper(paint(createRaster(500, 500), (x, y) => (x + y * 0.6 < 520 ? [240, 238, 230] : [140, 138, 130])))).toBeNull();
    expect(
      detectPaper(
        paint(createRaster(300, 300), (x, y) => {
          const v = (x * 37 + y * 91) % 255;
          return [v, v, v];
        }),
      ),
    ).toBeNull();
  });
});

describe('lighting correction', () => {
  const lit = () =>
    paint(createRaster(400, 400), (x, y) => {
      const l = 250 - 0.3 * x - 0.15 * y,
        line = Math.abs(y - 200) < 2 || Math.abs(x - 300) < 2;
      const v = line ? l * 0.4 : l;
      return [v, v * 0.98, v * 0.88];
    });
  it('background estimate follows the light and ignores the lines', () => {
    const g = toGray(lit());
    let worst = 0;
    forEachBackground(estimateBackground(g), 400, 400, (i, b) => {
      const x = i % 400,
        y = (i / 400) | 0;
      if (x > 20 && x < 380 && y > 20 && y < 380) worst = Math.max(worst, Math.abs(b - (250 - 0.3 * x - 0.15 * y) * 0.985));
    });
    expect(worst).toBeLessThan(12);
  });
  it('bridges large filled areas instead of treating them as shadow', () => {
    const g = toGray(paint(createRaster(400, 400), (x, y) => (Math.hypot(x - 200, y - 200) < 70 ? [25, 25, 25] : [240, 240, 240])));
    let mid = 0;
    forEachBackground(estimateBackground(g), 400, 400, (i, b) => {
      if (i === 200 * 400 + 200) mid = b;
    });
    expect(mid).toBeGreaterThan(200);
  });
  it('flattens uneven light and keeps the drawing dark', () => {
    const out = toGray(correctTone(lit(), DEFAULT_TONE)).data;
    const paper = [out[30 * 400 + 30]!, out[370 * 400 + 370]!, out[30 * 400 + 370]!];
    expect(Math.max(...paper) - Math.min(...paper)).toBeLessThan(18);
    expect(Math.min(...paper)).toBeGreaterThan(235);
    expect(out[200 * 400 + 100]!).toBeLessThan(150);
  });
  it('neutral settings leave the scan alone', () => {
    const r = lit(),
      out = correctTone(r, NEUTRAL_TONE);
    let worst = 0;
    for (let i = 0; i < r.data.length; i++) worst = Math.max(worst, Math.abs(r.data[i]! - out.data[i]!));
    expect(worst).toBeLessThanOrEqual(3);
  });
  it('never changes the picture it was given', () => {
    const r = lit(),
      copy = r.data.slice();
    correctTone(r, { ...DEFAULT_TONE, invert: true });
    expect(r.data).toEqual(copy);
  });
});
