import type { Point } from '../types';
import { clamp } from '../math';
import type { Path } from '../stroke/bezier';
import { fitPath, node } from '../stroke/bezier';
import { findCorners } from '../stroke/corners';
import { resample, smoothVar, smoothWidths } from '../stroke/polyline';
import type { VectorObject } from './object';
import { flatOf } from './object';

export interface InputPoint extends Point {
  /** 0..1; 0.5 for devices without pressure. */
  pressure: number;
}

/** Fits a drawn gesture to an editable path. `streamline` 0..1 steadies the hand while drawing. */
export function pathFromInput(input: InputPoint[], width: (p: InputPoint, t: number) => number, streamline: number, tolerance: number): Path {
  const pts: number[] = [];
  input.forEach((p, i) => {
    const l = pts.length;
    if (!l || Math.hypot(p.x - pts[l - 3]!, p.y - pts[l - 2]!) > tolerance * 0.25) pts.push(p.x, p.y, width(p, input.length > 1 ? i / (input.length - 1) : 0));
  });
  if (pts.length <= 3) return { nodes: [node(pts[0]!, pts[1]!, pts[2]!)], closed: false };
  const s = resample(pts, false, Math.max(0.2, tolerance));
  if (s.n < 4) return { nodes: [node(s.x[0]!, s.y[0]!, s.w[0]!), node(s.x[s.n - 1]!, s.y[s.n - 1]!, s.w[s.n - 1]!)], closed: false };
  const corners = findCorners({ ...s, x: smoothVar(s.x, 1.5, false), y: smoothVar(s.y, 1.5, false) }, 7, 0.6);
  const x = s.x.slice(),
    y = s.y.slice();
  const stops = [0, ...corners, s.n - 1];
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i]!,
      b = stops[i + 1]!;
    const sx = smoothVar(s.x, 0.8 + streamline * 7, false, a, b),
      sy = smoothVar(s.y, 0.8 + streamline * 7, false, a, b);
    for (let k = a; k <= b; k++) {
      x[k] = sx[k]!;
      y[k] = sy[k]!;
    }
  }
  return fitPath({ ...s, x, y, w: smoothWidths(s.w, false, 3) }, corners, tolerance * 0.8, tolerance);
}

const KAPPA = 0.5522847498;

export function linePath(a: Point, b: Point, w: number): Path {
  return { nodes: [node(a.x, a.y, w, true), node(b.x, b.y, w, true)], closed: false };
}

export function rectPath(a: Point, b: Point, w: number): Path {
  return { nodes: [node(a.x, a.y, w, true), node(b.x, a.y, w, true), node(b.x, b.y, w, true), node(a.x, b.y, w, true)], closed: true };
}

export function ellipsePath(cx: number, cy: number, rx: number, ry: number, w: number, angle = 0): Path {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const at = (x: number, y: number, tx: number, ty: number) => {
    const n = node(cx + x * c - y * s, cy + x * s + y * c, w);
    n.outX = tx * c - ty * s;
    n.outY = tx * s + ty * c;
    n.inX = -n.outX;
    n.inY = -n.outY;
    return n;
  };
  return { nodes: [at(rx, 0, 0, ry * KAPPA), at(0, ry, -rx * KAPPA, 0), at(-rx, 0, 0, -ry * KAPPA), at(0, -ry, rx * KAPPA, 0)], closed: true };
}

export type SnapShape = 'line' | 'circle' | 'ellipse' | 'rectangle' | 'arc';

/** Replaces a path by the best-fitting geometric form. Only ever called when the artist asks for it. */
export function snapPath(p: Path, shape: SnapShape): Path {
  const f = flatOf(p);
  const n = f.length / 3;
  if (n < 2) return p;
  // Even spacing, so dense parts do not pull the fit.
  const s = resample(f, p.closed, Math.max(0.5, Math.hypot(f[0]! - f[f.length - 3]!, f[1]! - f[f.length - 2]!) / 200 + 0.5));
  const w = s.w.reduce((a, b) => a + b, 0) / s.n;
  const mx = s.x.reduce((a, b) => a + b, 0) / s.n,
    my = s.y.reduce((a, b) => a + b, 0) / s.n;
  let xx = 0,
    yy = 0,
    xy = 0;
  for (let i = 0; i < s.n; i++) {
    const dx = s.x[i]! - mx,
      dy = s.y[i]! - my;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  const c = Math.cos(angle),
    q = Math.sin(angle);
  let u0 = Infinity,
    u1 = -Infinity,
    v0 = Infinity,
    v1 = -Infinity;
  for (let i = 0; i < s.n; i++) {
    const dx = s.x[i]! - mx,
      dy = s.y[i]! - my,
      u = dx * c + dy * q,
      v = -dx * q + dy * c;
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  const back = (u: number, v: number): Point => ({ x: mx + u * c - v * q, y: my + u * q + v * c });
  if (shape === 'line') {
    const start = (s.x[0]! - mx) * c + (s.y[0]! - my) * q,
      end = (s.x[s.n - 1]! - mx) * c + (s.y[s.n - 1]! - my) * q;
    return linePath(back(start, 0), back(end, 0), w);
  }
  if (shape === 'rectangle') {
    // Axis-aligned when it nearly is; a square has no reliable main axis of its own.
    const tilt = Math.abs(((angle + Math.PI * 2) % (Math.PI / 2)) - Math.PI / 4) > Math.PI / 4 - 0.12;
    if (tilt || Math.abs(xx - yy) < 0.15 * (xx + yy)) {
      const x0 = Math.min(...s.x),
        x1 = Math.max(...s.x),
        y0 = Math.min(...s.y),
        y1 = Math.max(...s.y);
      return rectPath({ x: x0, y: y0 }, { x: x1, y: y1 }, w);
    }
    return { nodes: [back(u0, v0), back(u1, v0), back(u1, v1), back(u0, v1)].map((k) => node(k.x, k.y, w, true)), closed: true };
  }
  const circle = fitCircle(s.x, s.y);
  if (shape === 'circle') return circle ? ellipsePath(circle.x, circle.y, circle.r, circle.r, w) : p;
  if (shape === 'ellipse') {
    const m = back((u0 + u1) / 2, (v0 + v1) / 2);
    return ellipsePath(m.x, m.y, (u1 - u0) / 2, (v1 - v0) / 2, w, angle);
  }
  if (!circle) return p;
  const a0 = Math.atan2(s.y[0]! - circle.y, s.x[0]! - circle.x),
    am = Math.atan2(s.y[s.n >> 1]! - circle.y, s.x[s.n >> 1]! - circle.x),
    a1 = Math.atan2(s.y[s.n - 1]! - circle.y, s.x[s.n - 1]! - circle.x);
  const turn = (a: number) => (a + Math.PI * 4) % (Math.PI * 2);
  const sweep = turn(a1 - a0) > turn(am - a0) ? turn(a1 - a0) : turn(a1 - a0) - Math.PI * 2;
  const parts = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2))),
    step = sweep / parts,
    h = (4 / 3) * Math.tan(step / 4) * circle.r;
  const nodes = Array.from({ length: parts + 1 }, (_, i) => {
    const a = a0 + step * i,
      k = node(circle.x + Math.cos(a) * circle.r, circle.y + Math.sin(a) * circle.r, w);
    k.outX = -Math.sin(a) * h;
    k.outY = Math.cos(a) * h;
    k.inX = -k.outX;
    k.inY = -k.outY;
    return k;
  });
  return { nodes, closed: false };
}

function fitCircle(x: Float64Array, y: Float64Array): { x: number; y: number; r: number } | null {
  const n = x.length;
  const mx = x.reduce((a, b) => a + b, 0) / n,
    my = y.reduce((a, b) => a + b, 0) / n;
  let suu = 0,
    svv = 0,
    suv = 0,
    a = 0,
    b = 0;
  for (let i = 0; i < n; i++) {
    const u = x[i]! - mx,
      v = y[i]! - my,
      q = u * u + v * v;
    suu += u * u;
    svv += v * v;
    suv += u * v;
    a += u * q;
    b += v * q;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-9) return null;
  const cu = (a * svv - b * suv) / (2 * det),
    cv = (b * suu - a * suv) / (2 * det);
  return { x: mx + cu, y: my + cv, r: Math.sqrt(cu * cu + cv * cv + (suu + svv) / n) };
}

/**
 * Rubs out the part of a stroke under a round eraser moved along `trail`.
 * Returns the pieces left over, or null when the eraser missed.
 */
export function eraseFromStroke(o: VectorObject, trail: Point[], radius: number): Path[] | null {
  if (o.kind !== 'stroke') return null;
  let touched = false;
  const out: Path[] = [];
  for (const p of o.paths) {
    const f = flatOf(p);
    if (f.length < 6) {
      if (hit(f[0]!, f[1]!, f[2]! / 2)) touched = true;
      else out.push(p);
      continue;
    }
    const s = resample(f, p.closed, Math.max(0.5, radius / 6));
    const gone = Array.from({ length: s.n }, (_, i) => hit(s.x[i]!, s.y[i]!, s.w[i]! * 0.25));
    if (!gone.includes(true)) {
      out.push(p);
      continue;
    }
    touched = true;
    const start = p.closed ? gone.indexOf(true) : 0;
    let run: number[] = [];
    const flush = () => {
      if (run.length >= 6) {
        const r = resample(run, false, s.step);
        out.push(fitPath(r, findCorners(r, 6 / s.step, 0.7), Math.max(0.3, radius * 0.05)));
      }
      run = [];
    };
    for (let k = 0; k < s.n; k++) {
      const i = (start + k) % s.n;
      if (gone[i]) flush();
      else run.push(s.x[i]!, s.y[i]!, s.w[i]!);
    }
    flush();
  }
  return touched ? out : null;

  function hit(x: number, y: number, slack: number): boolean {
    const r = radius + slack;
    if (trail.length === 1) return Math.hypot(x - trail[0]!.x, y - trail[0]!.y) <= r;
    for (let i = 1; i < trail.length; i++) {
      const a = trail[i - 1]!,
        b = trail[i]!,
        dx = b.x - a.x,
        dy = b.y - a.y,
        l2 = dx * dx + dy * dy;
      const t = l2 ? clamp(((x - a.x) * dx + (y - a.y) * dy) / l2, 0, 1) : 0;
      if (Math.hypot(x - a.x - dx * t, y - a.y - dy * t) <= r) return true;
    }
    return false;
  }
}

/** For every traced point of a corrected object: where it was and how far the line now runs from it. */
export function displacementOf(o: VectorObject): { x: number; y: number; d: number }[][] {
  if (!o.raw) return [];
  return o.raw.map((r, k) => {
    const f = o.paths[k] ? flatOf(o.paths[k]!) : [];
    const n = f.length / 3,
      out: { x: number; y: number; d: number }[] = [];
    let near = 0;
    for (let i = 0; i < r.points.length; i += 6) {
      const x = r.points[i]!,
        y = r.points[i + 1]!;
      let best = Infinity,
        at = near;
      const span = i === 0 || n < 80 ? n : 60;
      for (let q = -span; q <= span; q++) {
        const j = o.paths[k]!.closed ? (((near + q) % n) + n) % n : near + q;
        if (j < 0 || j >= n) continue;
        const m = o.paths[k]!.closed ? (j + 1) % n : Math.min(n - 1, j + 1);
        const ax = f[j * 3]!,
          ay = f[j * 3 + 1]!,
          dx = f[m * 3]! - ax,
          dy = f[m * 3 + 1]! - ay,
          l2 = dx * dx + dy * dy;
        const t = l2 ? clamp(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1) : 0;
        const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
        if (d < best) {
          best = d;
          at = j;
        }
      }
      near = at;
      out.push({ x, y, d: best });
    }
    return out;
  });
}
