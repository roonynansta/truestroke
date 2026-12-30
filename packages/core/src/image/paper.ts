import type { Point, Quad, Raster } from '../types';
import { angleBetween, clamp } from '../math';
import { fitRaster, gaussianBlur, histogram, otsu, toGray } from './ops';
import { isConvexQuad } from './perspective';

export interface PaperDetection {
  quad: Quad;
  /** 0..1: how well the outline fits a sheet of paper. */
  confidence: number;
}

/**
 * Looks for one bright sheet of paper on a darker surface.
 *
 * Bright region -> largest component -> convex hull -> four strongest sides -> their crossings.
 * Returns null when there is no convincing sheet, for example a flat scan that fills the frame.
 */
export function detectPaper(src: Raster): PaperDetection | null {
  const small = fitRaster(src, 480);
  const scale = src.width / small.width;
  const { width: w, height: h } = small;
  const plain = toGray(small),
    gray = gaussianBlur(plain, 2);
  const base = otsu(histogram(gray.data));
  let best: PaperDetection | null = null;
  for (const t of [base, clamp(base + 18, 0, 250), clamp(base - 18, 5, 255)]) {
    const region = largestBright(gray.data, w, h, t);
    if (!region) continue;
    const hull = convexHull(region.points);
    const quad = hullToQuad(hull);
    if (!quad || !isConvexQuad(quad)) continue;
    const area = polygonArea(quad);
    const share = area / (w * h);
    if (share < 0.12) continue;
    const touching = quad.filter((p) => p.x < 3 || p.y < 3 || p.x > w - 4 || p.y > h - 4).length;
    if (share > 0.96 || (touching === 4 && share > 0.9)) continue;
    if (isShadow(quad, w, h)) continue;
    const fill = clamp(region.filled / area, 0, 1);
    const hullFit = clamp(polygonArea(hull) / area, 0, 1);
    let square = 1;
    for (let i = 0; i < 4; i++) {
      const a = quad[(i + 3) % 4]!,
        b = quad[i]!,
        c = quad[(i + 1) % 4]!;
      square = Math.min(square, 1 - Math.abs(angleBetween(a.x - b.x, a.y - b.y, c.x - b.x, c.y - b.y) - Math.PI / 2) / (Math.PI / 2));
    }
    const confidence = clamp((hullFit - 0.8) / 0.2, 0, 1) * clamp((fill - 0.6) / 0.35, 0, 1) * clamp(square * 1.4, 0, 1);
    if (confidence > (best?.confidence ?? 0.3) && hasEdges(plain.data, w, h, quad))
      best = { confidence, quad: inset(quad, 0.012).map((p) => ({ x: clamp(p.x * scale, 0, src.width), y: clamp(p.y * scale, 0, src.height) })) as Quad };
  }
  return best;
}

/**
 * A page that fills the picture, with a hard shadow across one corner, also looks like a bright form with four sides. But
 * three of them are the picture's own, and the fourth runs askew: straightening to it would squash the drawing.
 */
function isShadow(quad: Quad, w: number, h: number): boolean {
  const side = quad.map((a, i) => {
    const b = quad[(i + 1) % 4]!,
      both = (f: (p: Point) => boolean) => f(a) && f(b);
    return {
      rim: both((p) => p.x < 6) || both((p) => p.y < 6) || both((p) => p.x > w - 7) || both((p) => p.y > h - 7),
      x: b.x - a.x,
      y: b.y - a.y,
    };
  });
  const inner = side.findIndex((s) => !s.rim);
  if (side.filter((s) => s.rim).length !== 3) return false;
  const a = side[inner]!,
    b = side[(inner + 2) % 4]!;
  return angleBetween(a.x, a.y, -b.x, -b.y) > 0.26;
}

/**
 * Every side that lies inside the picture has to be the edge of a sheet: a sudden step from paper to something darker,
 * all along. In a close-up the light falls off or a hand's shadow crosses the paper, and that is a gentle slope.
 * Cutting a drawing in two is far worse than leaving some table around it.
 */
function hasEdges(d: Uint8Array, w: number, h: number, quad: Quad): boolean {
  const at = (x: number, y: number) => {
    const i = Math.round(x),
      j = Math.round(y);
    return i < 0 || j < 0 || i >= w || j >= h ? NaN : d[j * w + i]!;
  };
  const middle = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
  return quad.every((a, i) => {
    const b = quad[(i + 1) % 4]!,
      l = Math.hypot(b.x - a.x, b.y - a.y) || 1,
      nx = (b.y - a.y) / l,
      ny = -(b.x - a.x) / l,
      steps: number[] = [];
    let sudden = 0;
    for (let e = 2; e < 48; e++) {
      const x = a.x + ((b.x - a.x) * e) / 50,
        y = a.y + ((b.y - a.y) * e) / 50,
        out = [7, 9, 11].map((q) => at(x + nx * q, y + ny * q)),
        inn = [7, 9, 11].map((q) => at(x - nx * q, y - ny * q));
      if ([...out, ...inn].some(Number.isNaN)) continue;
      const step = middle(inn) - middle(out);
      steps.push(step);
      let most = 0;
      for (let q = -6; q <= 6; q++) most = Math.max(most, at(x + nx * (q - 1.5), y + ny * (q - 1.5)) - at(x + nx * (q + 1.5), y + ny * (q + 1.5)));
      if (step > 12 && most > step * 0.6) sudden++;
    }
    // Too little of it in view: the sheet runs out of the picture on this side.
    if (steps.length < 10) return true;
    return middle(steps) > 20 && sudden > steps.length * 0.35;
  });
}

/** Pulls the corners in a little, so the edge of the sheet is not mistaken for a drawn line. */
function inset(quad: Quad, amount: number): Quad {
  const cx = quad.reduce((s, p) => s + p.x, 0) / 4,
    cy = quad.reduce((s, p) => s + p.y, 0) / 4;
  return quad.map((p) => ({ x: p.x + (cx - p.x) * amount * 2, y: p.y + (cy - p.y) * amount * 2 })) as Quad;
}

function largestBright(d: Uint8Array, w: number, h: number, t: number) {
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let best: number[] = [];
  for (let s = 0; s < d.length; s++) {
    if (seen[s] || d[s]! <= t) continue;
    let top = 0;
    const px: number[] = [];
    stack[top++] = s;
    seen[s] = 1;
    while (top) {
      const i = stack[--top]!;
      px.push(i);
      const x = i % w;
      if (x > 0 && !seen[i - 1] && d[i - 1]! > t) {
        seen[i - 1] = 1;
        stack[top++] = i - 1;
      }
      if (x < w - 1 && !seen[i + 1] && d[i + 1]! > t) {
        seen[i + 1] = 1;
        stack[top++] = i + 1;
      }
      if (i >= w && !seen[i - w] && d[i - w]! > t) {
        seen[i - w] = 1;
        stack[top++] = i - w;
      }
      if (i < w * (h - 1) && !seen[i + w] && d[i + w]! > t) {
        seen[i + w] = 1;
        stack[top++] = i + w;
      }
    }
    if (px.length > best.length) best = px;
  }
  if (best.length < 100) return null;
  const lo = new Int32Array(h).fill(w),
    hi = new Int32Array(h).fill(-1);
  for (const i of best) {
    const y = (i / w) | 0,
      x = i % w;
    if (x < lo[y]!) lo[y] = x;
    if (x > hi[y]!) hi[y] = x;
  }
  const points: Point[] = [];
  for (let y = 0; y < h; y++) if (hi[y]! >= 0) points.push({ x: lo[y]!, y }, { x: hi[y]! + 1, y }, { x: lo[y]!, y: y + 1 }, { x: hi[y]! + 1, y: y + 1 });
  return { points, filled: best.length };
}

export function convexHull(points: Point[]): Point[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const q of list) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half(p.reverse())];
}

export function polygonArea(p: Point[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length]!;
    a += p[i]!.x * q.y - q.x * p[i]!.y;
  }
  return Math.abs(a) / 2;
}

/** Repeatedly removes the hull side whose removal adds the least area, until four sides remain. */
function hullToQuad(hull: Point[]): Quad | null {
  let poly = [...hull];
  while (poly.length > 4) {
    let bestI = -1,
      bestAdd = Infinity,
      bestP: Point | null = null;
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const a = poly[(i + n - 1) % n]!,
        b = poly[i]!,
        c = poly[(i + 1) % n]!,
        d = poly[(i + 2) % n]!;
      const x = lineCross(a, b, c, d);
      if (!x) continue;
      const add = polygonArea([b, x, c]);
      if (add < bestAdd) {
        bestAdd = add;
        bestI = i;
        bestP = x;
      }
    }
    if (bestI < 0 || !bestP) return null;
    const j = (bestI + 1) % n;
    poly[bestI] = bestP;
    poly.splice(j, 1);
  }
  if (poly.length !== 4) return null;
  if (signed(poly) < 0) poly = poly.reverse();
  let start = 0;
  for (let i = 1; i < 4; i++) if (poly[i]!.x + poly[i]!.y < poly[start]!.x + poly[start]!.y) start = i;
  return [0, 1, 2, 3].map((k) => poly[(start + k) % 4]!) as Quad;
}

const signed = (p: Point[]) => p.reduce((s, a, i) => s + a.x * p[(i + 1) % p.length]!.y - p[(i + 1) % p.length]!.x * a.y, 0);

/** Where line a-b, continued past b, meets line d-c, continued past c. */
function lineCross(a: Point, b: Point, c: Point, d: Point): Point | null {
  const ux = b.x - a.x,
    uy = b.y - a.y,
    vx = c.x - d.x,
    vy = c.y - d.y;
  const den = ux * vy - uy * vx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((d.x - a.x) * vy - (d.y - a.y) * vx) / den;
  const s = ((d.x - a.x) * uy - (d.y - a.y) * ux) / den;
  if (t < 1 || s < 1) return null;
  return { x: a.x + ux * t, y: a.y + uy * t };
}
