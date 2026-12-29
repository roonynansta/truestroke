/** Small, deterministic "hand" that draws on synthetic paper. Used only to make test drawings. */
import type { Point, Quad, Raster } from '@truestroke/core';
import { createRaster, homography, fullQuad } from '@truestroke/core';

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Line {
  /** Intended curve: Catmull-Rom through these points; repeat a point to make a corner. */
  pts: [number, number][];
  closed?: boolean;
  width?: number;
  /** Multiplies width along the line, t in 0..1. */
  profile?: (t: number) => number;
  dark?: number;
  /** Straight segments instead of a curve. */
  poly?: boolean;
  fill?: boolean;
  /** Colour of the pen at full strength; the drawing's own pen when left out. */
  ink?: [number, number, number];
  /** Parts left undrawn, as [from, to] in arc-length pixels measured from the middle. */
  gap?: number;
}

export interface Hand {
  tremor: number;
  wave: number;
  grain: number;
  pressure: number;
}

export function curve(l: Line, scale: number): Point[] {
  const p = l.pts.map(([x, y]) => ({ x: x * scale, y: y * scale }));
  const out: Point[] = [];
  const n = p.length;
  if (l.poly) {
    for (let i = 0; i < (l.closed ? n : n - 1); i++) {
      const a = p[i]!,
        b = p[(i + 1) % n]!,
        m = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y)));
      for (let k = 0; k < m; k++) out.push({ x: a.x + ((b.x - a.x) * k) / m, y: a.y + ((b.y - a.y) * k) / m });
    }
    if (!l.closed) out.push(p[n - 1]!);
    return out;
  }
  const at = (i: number) => (l.closed ? p[((i % n) + n) % n]! : p[Math.max(0, Math.min(n - 1, i))]!);
  for (let i = 0; i < (l.closed ? n : n - 1); i++) {
    const a = at(i - 1),
      b = at(i),
      c = at(i + 1),
      d = at(i + 2);
    const m = Math.max(1, Math.round(Math.hypot(c.x - b.x, c.y - b.y) * 1.2));
    // Centripetal parameterisation avoids loops and overshoot.
    const k = (u: Point, v: Point) => Math.max(1e-3, Math.sqrt(Math.hypot(v.x - u.x, v.y - u.y)));
    const t1 = k(a, b),
      t2 = t1 + k(b, c),
      t3 = t2 + k(c, d);
    for (let q = 0; q < m; q++) {
      const t = t1 + ((t2 - t1) * q) / m;
      const f = (u: number, v: number, s: number, e: number) => (u * (e - t) + v * (t - s)) / (e - s);
      const g = (ka: 'x' | 'y') => {
        const A1 = f(a[ka], b[ka], 0, t1),
          A2 = f(b[ka], c[ka], t1, t2),
          A3 = f(c[ka], d[ka], t2, t3);
        const B1 = f(A1, A2, 0, t2),
          B2 = f(A2, A3, t1, t3);
        return f(B1, B2, t1, t2);
      };
      out.push({ x: g('x'), y: g('y') });
    }
  }
  if (!l.closed) out.push(p[n - 1]!);
  return out;
}

export function lengths(p: Point[]): number[] {
  const s = [0];
  for (let i = 1; i < p.length; i++) s.push(s[i - 1]! + Math.hypot(p[i]!.x - p[i - 1]!.x, p[i]!.y - p[i - 1]!.y));
  return s;
}

/** Adds tremor: smooth random offsets that change direction every `wave` pixels or so. */
export function tremble(p: Point[], hand: Hand, rand: () => number, closed = false): Point[] {
  const s = lengths(p),
    total = s[s.length - 1]!;
  const m = Math.max(3, Math.round(total / (hand.wave / 2)));
  const knots = Array.from({ length: m + 1 }, () => ({ x: (rand() - 0.5) * 2 * hand.tremor, y: (rand() - 0.5) * 2 * hand.tremor }));
  if (closed) knots[m] = knots[0]!;
  return p.map((q, i) => {
    const u = (s[i]! / (total || 1)) * m,
      k = Math.min(m - 1, Math.floor(u)),
      f = u - k,
      e = f * f * (3 - 2 * f);
    return { x: q.x + knots[k]!.x * (1 - e) + knots[k + 1]!.x * e, y: q.y + knots[k]!.y * (1 - e) + knots[k + 1]!.y * e };
  });
}

/** Lays ink into a coverage buffer (0..1 darkness), keeping the darkest value. */
export function inkLine(
  buf: Float32Array,
  w: number,
  h: number,
  p: Point[],
  width: number,
  profile: (t: number) => number,
  dark: number,
  hand: Hand,
  rand: () => number,
  gap = 0,
): void {
  const s = lengths(p),
    total = s[s.length - 1]!;
  let press = 0;
  for (let i = 0; i < p.length; i++) {
    if (gap && Math.abs(s[i]! - total / 2) < gap / 2) continue;
    press += (rand() - 0.5) * 0.08 - press * 0.03;
    const r = (Math.max(0.3, width * profile(total ? s[i]! / total : 0)) * (1 + press * hand.pressure)) / 2;
    const { x, y } = p[i]!;
    for (let yy = Math.max(0, Math.floor(y - r - 1)); yy <= Math.min(h - 1, y + r + 1); yy++)
      for (let xx = Math.max(0, Math.floor(x - r - 1)); xx <= Math.min(w - 1, x + r + 1); xx++) {
        const c = Math.min(1, Math.max(0, r + 0.5 - Math.hypot(xx - x, yy - y))) * dark * (1 + press * hand.pressure * 0.8);
        const j = yy * w + xx;
        if (c > buf[j]!) buf[j] = c;
      }
  }
}

export function fillShape(buf: Float32Array, w: number, h: number, p: Point[], dark: number): void {
  for (let y = 0; y < h; y++) {
    const xs: number[] = [];
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const a = p[i]!,
        b = p[j]!;
      if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let x = Math.max(0, Math.ceil(xs[k]!)); x <= Math.min(w - 1, xs[k + 1]!); x++) buf[y * w + x] = Math.max(buf[y * w + x]!, dark);
  }
}

export interface PaperLook {
  tint: [number, number, number];
  grain: number;
  light?: (x: number, y: number) => number;
  tooth: number;
}

/** Smooth value noise, 0..1. */
export function noiseField(w: number, h: number, cell: number, rand: () => number): Float32Array {
  const c = Math.ceil(w / cell) + 2,
    r = Math.ceil(h / cell) + 2;
  const g = Float32Array.from({ length: c * r }, () => rand());
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = y / cell,
      y0 = v | 0,
      fy = v - y0;
    for (let x = 0; x < w; x++) {
      const u = x / cell,
        x0 = u | 0,
        fx = u - x0,
        i = y0 * c + x0;
      out[y * w + x] = (g[i]! * (1 - fx) + g[i + 1]! * fx) * (1 - fy) + (g[i + c]! * (1 - fx) + g[i + c + 1]! * fx) * fy;
    }
  }
  return out;
}

export interface InkCoat {
  buf: Float32Array;
  ink: [number, number, number];
}
export const GRAPHITE: [number, number, number] = [40, 40, 46];

export function onPaper(coats: InkCoat[], w: number, h: number, look: PaperLook, rand: () => number): Raster {
  const out = createRaster(w, h);
  const fine = noiseField(w, h, 1.7, rand),
    coarse = noiseField(w, h, 6, rand);
  for (let i = 0; i < w * h; i++) {
    const x = i % w,
      y = (i / w) | 0;
    const tooth = fine[i]! * 0.65 + coarse[i]! * 0.35;
    // Graphite catches on the paper's tooth; ink (tooth 0) does not.
    const l = (look.light?.(x / w, y / h) ?? 1) * (1 + (tooth - 0.5) * look.grain) + (rand() - 0.5) * 0.02;
    for (let k = 0; k < 3; k++) {
      let v = look.tint[k]!;
      for (const { buf, ink } of coats)
        if (buf[i]) {
          const a = Math.min(1, buf[i]! * (1 - look.tooth * Math.max(0, tooth - 0.35) * 1.5));
          v = v * (1 - a) + ink[k]! * a * (v / look.tint[k]!);
        }
      out.data[i * 4 + k] = v * l;
    }
    out.data[i * 4 + 3] = 255;
  }
  return out;
}

/** Photographs a page lying on a desk: places it inside `quad` of a larger picture. */
export function photograph(page: Raster, w: number, h: number, quad: Quad, rand: () => number, light: (x: number, y: number) => number): Raster {
  const m = homography(quad, fullQuad(page.width, page.height));
  const out = createRaster(w, h, [92, 70, 52, 255]);
  const wood = noiseField(w, h, 40, rand);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = m[6] * x + m[7] * y + m[8];
      const u = (m[0] * x + m[1] * y + m[2]) / d,
        v = (m[3] * x + m[4] * y + m[5]) / d;
      const o = (y * w + x) * 4,
        l = light(x / w, y / h);
      if (u >= 0 && v >= 0 && u < page.width - 1 && v < page.height - 1) {
        const x0 = u | 0,
          y0 = v | 0,
          fx = u - x0,
          fy = v - y0,
          p = (y0 * page.width + x0) * 4,
          r = page.width * 4;
        for (let k = 0; k < 3; k++)
          out.data[o + k] =
            ((page.data[p + k]! * (1 - fx) + page.data[p + 4 + k]! * fx) * (1 - fy) +
              (page.data[p + r + k]! * (1 - fx) + page.data[p + r + 4 + k]! * fx) * fy) *
            l;
      } else for (let k = 0; k < 3; k++) out.data[o + k]! *= (0.75 + 0.4 * wood[y * w + ((x * 0.15) | 0)]!) * l;
    }
  return out;
}
