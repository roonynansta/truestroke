import type { Point, Quad, Raster } from '../types';
import { clamp, dist } from '../math';
import { createRaster } from './ops';

/** Row-major 3x3 homography. */
export type Homography = [number, number, number, number, number, number, number, number, number];

/** Homography mapping four source points onto four destination points. */
export function homography(from: Quad, to: Quad): Homography {
  const m: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]!;
    const { x: u, y: v } = to[i]!;
    m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
    [m[c], m[p]] = [m[p]!, m[c]!];
    const pivot = m[c]![c]!;
    if (Math.abs(pivot) < 1e-12) throw new Error('The four corners do not form a usable shape.');
    for (let k = c; k < 9; k++) m[c]![k]! /= pivot;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = m[r]![c]!;
      if (f) for (let k = c; k < 9; k++) m[r]![k]! -= f * m[c]![k]!;
    }
  }
  return [...m.map((r) => r[8]!), 1] as Homography;
}

export function project(h: Homography, p: Point): Point {
  const d = h[6] * p.x + h[7] * p.y + h[8];
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / d, y: (h[3] * p.x + h[4] * p.y + h[5]) / d };
}

export const fullQuad = (w: number, h: number): Quad => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h },
];

export function quadOutputSize(quad: Quad, maxSide: number): { width: number; height: number } {
  const w = Math.max(dist(quad[0], quad[1]), dist(quad[3], quad[2]));
  const h = Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2]));
  const s = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(8, Math.round(w * s)), height: Math.max(8, Math.round(h * s)) };
}

export function isConvexQuad(q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i]!,
      b = q[(i + 1) % 4]!,
      c = q[(i + 2) % 4]!;
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-6) return false;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

/** Straightens the part of `src` inside `quad` into an upright rectangle (bilinear; averages when shrinking). */
export function warpQuad(src: Raster, quad: Quad, width: number, height: number): Raster {
  const inv = homography(fullQuad(width, height), quad);
  const out = createRaster(width, height);
  const { width: sw, height: sh, data: s } = src;
  const shrink = Math.max(dist(quad[0], quad[1]) / width, dist(quad[0], quad[3]) / height);
  const n = shrink > 1.4 ? Math.min(4, Math.ceil(shrink)) : 1;
  const acc = [0, 0, 0, 0];
  for (let y = 0, o = 0; y < height; y++)
    for (let x = 0; x < width; x++, o += 4) {
      acc[0] = acc[1] = acc[2] = acc[3] = 0;
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const px = x + (i + 0.5) / n,
            py = y + (j + 0.5) / n;
          const d = inv[6] * px + inv[7] * py + inv[8];
          const u = clamp((inv[0] * px + inv[1] * py + inv[2]) / d - 0.5, 0, sw - 1);
          const v = clamp((inv[3] * px + inv[4] * py + inv[5]) / d - 0.5, 0, sh - 1);
          const x0 = u | 0,
            y0 = v | 0;
          const fx = u - x0,
            fy = v - y0;
          const p = (y0 * sw + x0) * 4;
          const dx = x0 < sw - 1 ? 4 : 0,
            dy = y0 < sh - 1 ? sw * 4 : 0;
          const a = (1 - fx) * (1 - fy),
            b = fx * (1 - fy),
            c = (1 - fx) * fy,
            e = fx * fy;
          for (let k = 0; k < 4; k++) acc[k]! += s[p + k]! * a + s[p + dx + k]! * b + s[p + dy + k]! * c + s[p + dx + dy + k]! * e;
        }
      const t = 1 / (n * n);
      out.data[o] = acc[0]! * t;
      out.data[o + 1] = acc[1]! * t;
      out.data[o + 2] = acc[2]! * t;
      out.data[o + 3] = acc[3]! * t;
    }
  return out;
}
