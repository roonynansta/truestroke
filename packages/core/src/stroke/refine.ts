import { clamp, lerp, median, smoothstep } from '../math';
import type { RawPath } from '../extract/trace';
import { findCorners } from './corners';
import type { Path } from './bezier';
import { fitPath } from './bezier';
import type { Samples } from './polyline';
import { resample, smoothVar, smoothWidths } from './polyline';

export interface RefineParams {
  /** 0..100: how much hand jitter is removed. 0 keeps the extracted line. */
  strength: number;
  /** 0..100: keeps small deliberate shapes. */
  detail: number;
  /** 0..100: keeps gentle corners sharp. */
  corners: number;
  /** A side between two corners that strays less than this from a straight line becomes one, in canvas pixels. 0 is off. */
  straight: number;
  /** Furthest any point may move, in canvas pixels. */
  maxDisplacement: number;
  /** 0..100: how long a wobble can be and still be ironed out. */
  smoothness: number;
  /** 0..100: fewer editing points. */
  simplify: number;
  widthMode: 'original' | 'uniform';
  /** 0..100: evens out thickness along each line (original mode). */
  widthConsistency: number;
  /** Multiplier on the drawn thickness (original mode). */
  widthScale: number;
  /** Line thickness in uniform mode, in canvas pixels. */
  uniformWidth: number;
  gaps: boolean;
  /** Longest break that may be bridged, in canvas pixels. */
  maxGap: number;
  /** 0..100: how little evidence is enough to bridge a break. */
  gapSensitivity: number;
}

export const DEFAULT_REFINE: RefineParams = {
  strength: 50,
  detail: 60,
  corners: 60,
  straight: 0,
  maxDisplacement: 5,
  smoothness: 40,
  simplify: 45,
  widthMode: 'original',
  widthConsistency: 25,
  widthScale: 1,
  uniformWidth: 3,
  gaps: true,
  maxGap: 22,
  gapSensitivity: 60,
};

/** Defaults in pixels suited to a canvas of this size. */
export function refineDefaultsFor(width: number, height: number): RefineParams {
  const u = pixelUnit(width, height);
  return { ...DEFAULT_REFINE, maxDisplacement: round1(4 * u), maxGap: Math.round(22 * u), uniformWidth: round1(3 * u) };
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** 1 for a 1500 px drawing. Distances in the engine scale with it, so results do not depend on resolution. */
export const pixelUnit = (width: number, height: number): number => clamp(Math.max(width, height) / 1500, 0.35, 3);

export interface RefineMetrics {
  maxDisplacement: number;
  meanDisplacement: number;
  /** Largest relative change of the bounding box sides. */
  boundsChange: number;
  /** Relative change of enclosed area; 0 for open lines. */
  areaChange: number;
  cornersBefore: number;
  cornersAfter: number;
  /** 1 means identical shape; falls with displacement relative to size. */
  similarity: number;
  /** Bending energy left, 0..1 of the original. Lower is smoother. */
  roughness: number;
  /** 0..1: share of the requested correction kept after the shape checks. */
  applied: number;
}

export interface RefineResult {
  path: Path;
  metrics: RefineMetrics;
}

const LIMITS = { area: 0.03, bounds: 0.03 };

/**
 * Adaptive correction of one drawn line.
 *
 *  1. Split at deliberate corners, which never move.
 *  2. Smooth each piece with a radius that shrinks where the line curves tightly.
 *  3. Compare with the original. Deviations that swing back and forth are tremor and stay out;
 *     deviations that lean one way are shape and are put back.
 *  4. Limit how far any point moves.
 *  5. Measure area, bounds and corners. If the shape changed too much, back off until it did not.
 *  6. Fit Bezier curves with as few points as the tolerance allows.
 */
export function refineLine(raw: RawPath, p: RefineParams, unit: number): RefineResult {
  const spacing = Math.max(0.75, 1.2 * unit);
  const s = resample(raw.points, raw.closed, spacing);
  const strength = clamp(p.strength / 100, 0, 1);
  const calm = resampleCalm(s, unit);
  const reach = (lerp(9, 6, p.corners / 100) * unit + median(s.w) * 0.5) / s.step;
  // Clean artwork has no tremor to be fooled by, so even slight corners in it are meant.
  const corners = findCorners(calm, reach, (p.corners / 100) * (p.straight > 0 ? 1.2 : 1));
  if (p.straight > 0) seatCorners(s, corners, raw);
  const widths = refineWidths(s, p, unit);

  let applied = strength > 0 ? 1 : 0;
  let current: Samples = { ...s, w: widths };
  if (strength > 0 && s.n > 4) {
    const target = correct(s, corners, p, unit);
    for (let tries = 0; ; tries++) {
      current = blend(s, target, applied, widths);
      const change = shapeChange(s, current);
      if ((change.area <= LIMITS.area && change.bounds <= LIMITS.bounds) || tries >= 5) break;
      applied *= 0.6;
    }
  } else if (s.n > 4) {
    current = { ...calm, w: widths };
    if (p.straight > 0)
      for (const c of corners) {
        current.x[c] = s.x[c]!;
        current.y[c] = s.y[c]!;
      }
  }

  if (p.straight > 0) current = straightSides(current, corners, p.straight);
  const tolerance = lerp(0.35, 2.4, Math.pow(p.simplify / 100, 1.5)) * Math.max(0.6, unit) * (strength ? 1 : 0.8);
  const path = fitPath(current, corners, tolerance, lerp(0.3, 1.4, p.simplify / 100) * Math.max(0.6, unit));
  return { path, metrics: measure(s, current, corners, reach, p, applied) };
}

/** Even sampling steps over the very tip of a corner. This puts the sample back on it. */
function seatCorners(s: Samples, corners: number[], raw: RawPath): void {
  const p = raw.points;
  for (const c of corners) {
    const a = s.closed ? (c - 3 + s.n) % s.n : Math.max(0, c - 3),
      b = s.closed ? (c + 3) % s.n : Math.min(s.n - 1, c + 3),
      dx = s.x[b]! - s.x[a]!,
      dy = s.y[b]! - s.y[a]!,
      l = Math.hypot(dx, dy),
      x = s.x[c]!,
      y = s.y[c]!;
    // Tips fold back on themselves; there the farthest point from the middle of the opening is the tip.
    const off = (px: number, py: number) =>
      l > s.step * 2 ? Math.abs((px - s.x[a]!) * dy - (py - s.y[a]!) * dx) / l : Math.hypot(px - (s.x[a]! + s.x[b]!) / 2, py - (s.y[a]! + s.y[b]!) / 2);
    let far = off(x, y);
    for (let i = 0; i < p.length; i += 3) {
      if (Math.hypot(p[i]! - x, p[i + 1]! - y) > s.step * 1.5) continue;
      const d = off(p[i]!, p[i + 1]!);
      if (d > far) {
        far = d;
        s.x[c] = p[i]!;
        s.y[c] = p[i + 1]!;
      }
    }
  }
}

function straightSides(s: Samples, corners: number[], limit: number): Samples {
  const x = s.x.slice(),
    y = s.y.slice();
  corners.forEach((a, i) => {
    if (!s.closed && i + 1 >= corners.length) return;
    const b = i + 1 < corners.length ? corners[i + 1]! : corners[0]! + s.n,
      ax = s.x[a]!,
      ay = s.y[a]!,
      dx = s.x[b % s.n]! - ax,
      dy = s.y[b % s.n]! - ay,
      l = Math.hypot(dx, dy);
    if (l < 1) return;
    for (let k = a + 1; k < b; k++) if (Math.abs((s.x[k % s.n]! - ax) * dy - (s.y[k % s.n]! - ay) * dx) / l > limit) return;
    for (let k = a + 1; k < b; k++) {
      const t = (k - a) / (b - a);
      x[k % s.n] = ax + dx * t;
      y[k % s.n] = ay + dy * t;
    }
  });
  return { ...s, x, y };
}

/** Fits an editable path to a traced line with only pixel stair-steps removed. */
export function traceLine(raw: RawPath, unit: number): Path {
  return refineLine(raw, { ...DEFAULT_REFINE, strength: 0, corners: 75, simplify: 12, widthConsistency: 10 }, unit).path;
}

/** Removes pixel stair-steps only: far below any wobble a hand can make. */
function resampleCalm(s: Samples, unit: number): Samples {
  const sigma = (1.6 * Math.max(0.7, unit)) / s.step;
  return { ...s, x: smoothVar(s.x, sigma, s.closed), y: smoothVar(s.y, sigma, s.closed) };
}

function refineWidths(s: Samples, p: RefineParams, unit: number): Float64Array {
  if (p.widthMode === 'uniform') return new Float64Array(s.n).fill(p.uniformWidth);
  const smooth = smoothWidths(s.w, s.closed, Math.max(2, (5 * unit) / s.step));
  const mid = median(smooth);
  const even = clamp(p.widthConsistency / 100, 0, 1);
  return smooth.map((w) => Math.max(0.3, lerp(w, mid, even) * p.widthScale));
}

/**
 * The most a line may be smoothed before its own form goes: a fifth of its height for handwriting, which turns back and
 * forth all the time, and no limit for a line that simply goes somewhere.
 */
function formSize(s: Samples): number {
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (let i = 0; i < s.n; i++) {
    x0 = Math.min(x0, s.x[i]!);
    x1 = Math.max(x1, s.x[i]!);
    y0 = Math.min(y0, s.y[i]!);
    y1 = Math.max(y1, s.y[i]!);
  }
  const across = Math.max(1, Math.hypot(x1 - x0, y1 - y0)),
    winding = (s.n * s.step) / across;
  return winding < 1.15 ? Infinity : (Math.min(x1 - x0, y1 - y0) * 0.22) / smoothstep(1.15, 1.6, winding);
}

function correct(s: Samples, corners: number[], p: RefineParams, unit: number): { x: Float64Array; y: Float64Array } {
  const { n, closed, step } = s;
  const strength = p.strength / 100,
    detail = p.detail / 100;
  // Smoothing radius along the line. Hand tremor repeats every 10 to 60 px on a 1500 px drawing.
  const full = (lerp(1.5, 30, Math.pow(strength, 1.2)) * lerp(0.7, 1.5, p.smoothness / 100) * unit) / step,
    radius = Math.min(full, Math.max(1.5, formSize(s) / step));
  const outX = s.x.slice(),
    outY = s.y.slice();
  const pieces: [number, number][] = [];
  if (closed && corners.length === 0) pieces.push([0, n - 1]);
  else if (closed) corners.forEach((c, i) => pieces.push([c, i + 1 < corners.length ? corners[i + 1]! : corners[0]! + n]));
  else {
    const stops = [0, ...corners, n - 1];
    for (let i = 0; i + 1 < stops.length; i++) pieces.push([stops[i]!, stops[i + 1]!]);
  }

  for (const [a, b] of pieces) {
    const ring = closed && corners.length === 0;
    const m = b - a + 1;
    if (m < 5) continue;
    const x = new Float64Array(m),
      y = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      x[i] = s.x[(a + i) % n]!;
      y[i] = s.y[(a + i) % n]!;
    }

    // Radius of curvature of the overall shape, measured after a firm blur.
    const cx = smoothVar(x, radius * 0.9, ring),
      cy = smoothVar(y, radius * 0.9, ring);
    const sigma = new Float64Array(m);
    const reach = Math.max(2, Math.round(radius * 0.8));
    const tight = lerp(0.95, 0.4, detail);
    for (let i = 0; i < m; i++) {
      const i0 = ring ? (i - reach + m) % m : Math.max(0, i - reach),
        i1 = ring ? (i + reach) % m : Math.min(m - 1, i + reach);
      const ux = cx[i]! - cx[i0]!,
        uy = cy[i]! - cy[i0]!,
        vx = cx[i1]! - cx[i]!,
        vy = cy[i1]! - cy[i]!;
      const len = (Math.hypot(ux, uy) + Math.hypot(vx, vy)) / 2;
      const bend = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
      const curveRadius = bend > 1e-3 ? len / bend : Infinity;
      sigma[i] = Math.min(radius, Math.max(1.6 / step, curveRadius * tight));
    }
    const sig = smoothVar(sigma, Math.max(1, radius * 0.5), ring).map((v) => Math.max(0.5, v));

    // Two-pass kernel (2G - GG): removes ripples but barely shrinks curves.
    const twice = (v: Float64Array) => {
      const g = smoothVar(v, sig, ring);
      const back = smoothVar(
        v.map((q, i) => q - g[i]!),
        sig,
        ring,
      );
      return g.map((q, i) => q + back[i]!);
    };
    const sx = twice(x),
      sy = twice(y);

    // Tremor swings to both sides within one radius; shape leans one way.
    const rx = x.map((v, i) => v - sx[i]!),
      ry = y.map((v, i) => v - sy[i]!);
    const win = Math.max(1.5, radius * 0.75);
    const lx = smoothVar(rx, win, ring),
      ly = smoothVar(ry, win, ring);
    const mag = smoothVar(
      rx.map((v, i) => Math.hypot(v, ry[i]!)),
      win,
      ring,
    );
    for (let i = 0; i < m; i++) {
      const lean = mag[i]! > 1e-6 ? Math.hypot(lx[i]!, ly[i]!) / mag[i]! : 0;
      const keep = smoothstep(lerp(0.75, 0.3, detail), lerp(1.05, 0.7, detail), lean) * lerp(0.4, 1, detail);
      const j = (a + i) % n;
      if (!ring && (i === 0 || i === m - 1)) continue;
      outX[j] = sx[i]! + lx[i]! * keep;
      outY[j] = sy[i]! + ly[i]! * keep;
    }
  }

  // Soft limit: small moves pass untouched, large ones level off at the maximum.
  const cap = Math.max(0.01, p.maxDisplacement);
  const scale = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(outX[i]! - s.x[i]!, outY[i]! - s.y[i]!);
    scale[i] = d > cap * 0.6 ? (cap * (0.6 + 0.4 * Math.tanh((d / cap - 0.6) / 0.4))) / d : 1;
  }
  for (let i = 0; i < n; i++) {
    outX[i] = s.x[i]! + (outX[i]! - s.x[i]!) * scale[i]!;
    outY[i] = s.y[i]! + (outY[i]! - s.y[i]!) * scale[i]!;
  }
  return { x: outX, y: outY };
}

function blend(s: Samples, t: { x: Float64Array; y: Float64Array }, k: number, w: Float64Array): Samples {
  return { ...s, x: s.x.map((v, i) => lerp(v, t.x[i]!, k)), y: s.y.map((v, i) => lerp(v, t.y[i]!, k)), w };
}

function bounds(s: Samples) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (let i = 0; i < s.n; i++) {
    x0 = Math.min(x0, s.x[i]!);
    x1 = Math.max(x1, s.x[i]!);
    y0 = Math.min(y0, s.y[i]!);
    y1 = Math.max(y1, s.y[i]!);
  }
  return { w: x1 - x0, h: y1 - y0, size: Math.hypot(x1 - x0, y1 - y0) };
}

function area(s: Samples): number {
  let a = 0;
  for (let i = 0; i < s.n; i++) {
    const j = (i + 1) % s.n;
    a += s.x[i]! * s.y[j]! - s.x[j]! * s.y[i]!;
  }
  return Math.abs(a / 2);
}

function shapeChange(before: Samples, after: Samples) {
  const b = bounds(before),
    a = bounds(after);
  const base = Math.max(b.size, 1);
  const boundsChange = Math.max(Math.abs(a.w - b.w), Math.abs(a.h - b.h)) / base;
  const ab = area(before);
  return { bounds: boundsChange, area: before.closed && ab > 1 ? Math.abs(area(after) - ab) / ab : 0 };
}

function bending(s: Samples): number {
  let e = 0;
  const { n, x, y, closed } = s;
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
    const a = (i + n - 1) % n,
      b = (i + 1) % n;
    e += (x[a]! - 2 * x[i]! + x[b]!) ** 2 + (y[a]! - 2 * y[i]! + y[b]!) ** 2;
  }
  return e;
}

function measure(before: Samples, after: Samples, corners: number[], reach: number, p: RefineParams, applied: number): RefineMetrics {
  let max = 0,
    sum = 0;
  for (let i = 0; i < before.n; i++) {
    const d = Math.hypot(after.x[i]! - before.x[i]!, after.y[i]! - before.y[i]!);
    sum += d;
    if (d > max) max = d;
  }
  const change = shapeChange(before, after);
  const mean = sum / before.n;
  const e = bending(before);
  // Hold the finished line to a slightly gentler test, so a corner on the edge is not miscounted.
  const after2 = findCorners(after, reach, Math.min(p.straight > 0 ? 1.3 : 1, p.corners / 100 + 0.15));
  const kept = corners.filter((c) => after2.some((q) => Math.min(Math.abs(q - c), before.closed ? before.n - Math.abs(q - c) : Infinity) <= reach)).length;
  return {
    maxDisplacement: max,
    meanDisplacement: mean,
    boundsChange: change.bounds,
    areaChange: change.area,
    cornersBefore: corners.length,
    cornersAfter: kept,
    similarity: clamp(1 - (mean / Math.max(bounds(before).size, 1)) * 10, 0, 1),
    roughness: e > 0 ? clamp(bending(after) / e, 0, 1) : 1,
    applied,
  };
}

export function combineMetrics(list: { metrics: RefineMetrics; weight: number }[]): RefineMetrics | null {
  if (!list.length) return null;
  const total = list.reduce((s, m) => s + m.weight, 0) || 1;
  const avg = (k: keyof RefineMetrics) => list.reduce((s, m) => s + m.metrics[k] * m.weight, 0) / total;
  const top = (k: keyof RefineMetrics) => list.reduce((s, m) => Math.max(s, m.metrics[k]), 0);
  const add = (k: keyof RefineMetrics) => list.reduce((s, m) => s + m.metrics[k], 0);
  return {
    maxDisplacement: top('maxDisplacement'),
    meanDisplacement: avg('meanDisplacement'),
    boundsChange: top('boundsChange'),
    areaChange: top('areaChange'),
    cornersBefore: add('cornersBefore'),
    cornersAfter: add('cornersAfter'),
    similarity: avg('similarity'),
    roughness: avg('roughness'),
    applied: avg('applied'),
  };
}
