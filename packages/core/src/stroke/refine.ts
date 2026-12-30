import { clamp, lerp, median, smoothstep } from '../math';
import type { RawPath } from '../extract/trace';
import { findCorners, findKinks } from './corners';
import type { Path } from './bezier';
import { fitPath } from './bezier';
import type { Samples } from './polyline';
import { fairCurve } from './fair';
import { between, onCircle, roundOf, roundPath } from './circle';
import type { Round } from './circle';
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
  /** Furthest any point may move, in canvas pixels. A line that is made a true circle is the exception. */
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
  /** Lead ends up to the line they are heading for, take off short tails and close almost closed lines. */
  tidyEnds: boolean;
  /** Make a line that was plainly meant as a circle a true one. */
  round: boolean;
  gaps: boolean;
  /** Longest break that may be bridged, in canvas pixels. */
  maxGap: number;
  /** 0..100: how little evidence is enough to bridge a break. */
  gapSensitivity: number;
}

export const DEFAULT_REFINE: RefineParams = {
  strength: 60,
  detail: 60,
  corners: 60,
  straight: 0,
  maxDisplacement: 12,
  smoothness: 60,
  simplify: 45,
  widthMode: 'original',
  widthConsistency: 25,
  widthScale: 1,
  uniformWidth: 3,
  tidyEnds: true,
  round: true,
  gaps: true,
  maxGap: 22,
  gapSensitivity: 60,
};

/** Defaults in pixels suited to a canvas of this size. */
export function refineDefaultsFor(width: number, height: number): RefineParams {
  const u = pixelUnit(width, height);
  return { ...DEFAULT_REFINE, maxDisplacement: round1(12 * u), maxGap: Math.round(22 * u), uniformWidth: round1(3 * u) };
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
 *  1. Find the deliberate corners, sharp and gentle. They never move, and each piece between two of them is handled alone.
 *  2. A piece that only trembles around a straight line becomes one.
 *  3. Every other piece is laid as a stiff strip along the drawn line. It is softened only where it would stray too
 *     far from the hand, so wobbles go whatever their length and real bends stay (see fair.ts).
 *  4. Limit how far any point moves.
 *  5. Measure area, bounds and corners. If the shape changed too much, back off until it did not.
 *  6. Fit Bezier curves with as few points as the tolerance allows.
 */
export function refineLine(raw: RawPath, p: RefineParams, unit: number): RefineResult {
  const l = smoothLine(raw, p, unit);
  makeRound(l, p, unit);
  return fitLine(l, p, unit);
}

/** A line after correction, before curves are fitted to it. */
export interface SmoothLine {
  before: Samples;
  after: Samples;
  corners: number[];
  reach: number;
  applied: number;
  /** Set when the line was plainly meant as a circle; `after` then lies on it. */
  round?: Round;
}

export function smoothLine(raw: RawPath, p: RefineParams, unit: number, held?: readonly [boolean, boolean]): SmoothLine {
  const spacing = Math.max(0.75, 1.2 * unit);
  const s = resample(raw.points, raw.closed, spacing);
  const strength = clamp(p.strength / 100, 0, 1);
  const calm = resampleCalm(s, unit);
  const reach = (lerp(9, 6, p.corners / 100) * unit + median(s.w) * 0.5) / s.step;
  // Clean artwork has no tremor to be fooled by, so even slight corners in it are meant.
  const corners = findCorners(calm, reach, (p.corners / 100) * (p.straight > 0 ? 1.2 : 1));
  if (strength > 0 && !p.straight) {
    // Gentler ones, seen only from further away.
    const apart = Math.round(reach * 1.2);
    for (const k of findKinks(calm, Math.round((34 * unit + median(s.w) * 0.5) / s.step), p.corners / 100))
      if (corners.every((c) => Math.min(Math.abs(c - k), s.closed ? s.n - Math.abs(c - k) : Infinity) > apart)) corners.push(k);
    corners.sort((a, b) => a - b);
    // Right where a line rests on another, their ink runs together; a bend there is the ink's, not the hand's.
    const blot = (median(s.w) * 4.5) / s.step;
    if (!s.closed && s.n > blot * 3)
      for (let i = corners.length - 1; i >= 0; i--) if ((held?.[0] && corners[i]! < blot) || (held?.[1] && corners[i]! > s.n - 1 - blot)) corners.splice(i, 1);
    if (p.round) dropHalfBows(calm, corners, reach);
  }
  if (p.straight > 0) seatCorners(s, corners, raw);
  const widths = refineWidths(s, p, unit);

  let applied = strength > 0 ? 1 : 0;
  let current: Samples = { ...s, w: widths };
  if (strength > 0 && s.n > 4) {
    const target = correct(s, calm, corners, p, unit);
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
  return { before: s, after: current, corners, reach, applied };
}

export function fitLine(l: SmoothLine, p: RefineParams, unit: number): RefineResult {
  const strength = clamp(p.strength / 100, 0, 1);
  const tolerance = lerp(0.35, 2.4, Math.pow(p.simplify / 100, 1.5)) * Math.max(0.6, unit) * (strength ? 1 : 0.8);
  const path = l.round ? roundPath(l.round, l.after.w) : fitPath(l.after, l.corners, tolerance, lerp(0.3, 1.4, p.simplify / 100) * Math.max(0.6, unit));
  return { path, metrics: measure(l.before, l.after, l.corners, l.reach, p, l.applied, l.round) };
}

/** Turns a line that was plainly meant as a circle into one. `held` says which of its ends rest on another line. */
export function makeRound(l: SmoothLine, p: RefineParams, unit: number, held?: readonly [boolean, boolean]): boolean {
  if (!p.round || p.strength <= 0 || p.straight > 0) return false;
  const sigma = (3 * unit) / l.before.step,
    { before } = l,
    round = roundOf({ ...before, x: smoothVar(before.x, sigma, before.closed), y: smoothVar(before.y, sigma, before.closed) }, unit, held, p.corners / 100);
  if (!round) return false;
  layRound(l, round);
  return true;
}

function layRound(l: SmoothLine, round: Round): void {
  l.round = round;
  l.after = onCircle(round, l.after);
  l.corners = [];
}

/** Lets a part of a circle run from one point to another. */
export function spanRound(l: SmoothLine, a: { x: number; y: number }, b: { x: number; y: number }): void {
  if (l.round) layRound(l, between(l.round, a.x, a.y, b.x, b.y));
}

/** Moves one end of a corrected line to a point, letting the move fade out along the line. */
export function pullEnd(l: SmoothLine, end: 0 | 1, x: number, y: number, over: number): void {
  const s = l.after,
    n = s.n,
    at = (k: number) => (end ? n - 1 - k : k),
    dx = x - s.x[at(0)]!,
    dy = y - s.y[at(0)]!;
  const reach = Math.min(n - 1, Math.max(4, Math.round(Math.max(over, Math.hypot(dx, dy) * 8) / s.step)));
  for (let k = 0; k <= reach; k++) {
    const f = 1 - smoothstep(0, 1, k / reach);
    s.x[at(k)] = s.x[at(k)]! + dx * f;
    s.y[at(k)] = s.y[at(k)]! + dy * f;
  }
}

/**
 * A bow that is drawn half round and half angular, like the bowls of a B in block letters, was meant to be round all the
 * way: its soft corners go. A shape whose turns are all corners, like a stop sign, has nothing round about it and keeps them.
 */
function dropHalfBows(s: Samples, corners: number[], reach: number): void {
  const m = corners.length,
    { n, x, y } = s;
  if (m < 3) return;
  const r = Math.max(2, Math.round(reach * 1.3)),
    at = (i: number) => (s.closed ? ((i % n) + n) % n : clamp(i, 0, n - 1)),
    way = (i: number, d: number) => Math.atan2(y[at(i + d)]! - y[at(i)]!, x[at(i + d)]! - x[at(i)]!),
    wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2)),
    turn = corners.map((c) => wrap(way(c, r) - way(c - r, r))),
    soft = turn.map((t) => Math.abs(t) < 0.95),
    gone = new Set<number>();
  const hard = turn.flatMap((_, i) => (soft[i] ? [] : [i]));
  hard.forEach((a, h) => {
    if (!s.closed && h + 1 >= hard.length) return;
    const b = h + 1 < hard.length ? hard[h + 1]! : hard[0]! + m,
      inside = Array.from({ length: b - a - 1 }, (_, i) => (a + 1 + i) % m);
    if (!inside.length || inside.some((i) => Math.sign(turn[i]!) !== Math.sign(turn[inside[0]!]!))) return;
    const from = corners[a]!,
      to = corners[b % m]! + (b >= m ? n : 0);
    let whole = 0;
    for (let k = from + 1; k + 2 * r < to; k += r) whole += wrap(way(k + r, r) - way(k, r));
    const sharp = inside.reduce((q, i) => q + turn[i]!, 0),
      sign = Math.sign(sharp);
    // The bow turns through a good deal more than its corners do, all of it one way. One that goes further round than a
    // half is a box or the like, not a bow.
    if (whole * sign > 2 && whole * sign < 3.5 && (whole - sharp) * sign > 0.6) for (const i of inside) gone.add(corners[i]!);
  });
  for (let i = m - 1; i >= 0; i--) if (gone.has(corners[i]!)) corners.splice(i, 1);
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

/** Size of the form a line describes: its whole reach for a line that goes somewhere, its height for writing that turns back and forth. */
function formSize(x: Float64Array, y: Float64Array, step: number): number {
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (let i = 0; i < x.length; i++) {
    x0 = Math.min(x0, x[i]!);
    x1 = Math.max(x1, x[i]!);
    y0 = Math.min(y0, y[i]!);
    y1 = Math.max(y1, y[i]!);
  }
  const across = Math.max(1, Math.hypot(x1 - x0, y1 - y0)),
    winding = (x.length * step) / across;
  return lerp(across, Math.min(x1 - x0, y1 - y0), smoothstep(1.15, 1.8, winding));
}

function correct(s: Samples, calm: Samples, corners: number[], p: RefineParams, unit: number): { x: Float64Array; y: Float64Array } {
  const { n, closed, step } = s;
  const strength = clamp(p.strength / 100, 0, 1),
    detail = clamp(p.detail / 100, 0, 1);
  const outX = calm.x.slice(),
    outY = calm.y.slice();
  const pieces: [number, number][] = [];
  if (closed && corners.length === 0) pieces.push([0, n - 1]);
  else if (closed) corners.forEach((c, i) => pieces.push([c, i + 1 < corners.length ? corners[i + 1]! : corners[0]! + n]));
  else {
    const stops = [0, ...corners, n - 1];
    for (let i = 0; i + 1 < stops.length; i++) pieces.push([stops[i]!, stops[i + 1]!]);
  }
  const most = Math.min(lerp(1, 13, Math.pow(strength, 1.4)) * unit * lerp(1, 0.35, smoothstep(0.6, 1, detail)), p.maxDisplacement),
    longest = lerp(200, 1400, p.smoothness / 100) * unit;
  for (const [a, b] of pieces) {
    const ring = closed && corners.length === 0;
    const m = b - a + 1;
    if (m < 5) continue;
    const x = new Float64Array(m),
      y = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      x[i] = calm.x[(a + i) % n]!;
      y[i] = calm.y[(a + i) % n]!;
    }
    const pinStart = !ring && (closed || a > 0),
      pinEnd = !ring && (closed || b < n - 1);
    if (!ring) {
      x[0] = s.x[a % n]!;
      y[0] = s.y[a % n]!;
      x[m - 1] = s.x[b % n]!;
      y[m - 1] = s.y[b % n]!;
    }
    // Small forms get a narrow band, so handwriting keeps its loops.
    const band = Math.min(most, Math.max(0.4 * unit, formSize(x, y, step) * lerp(0.09, 0.035, detail)));
    const line = straighten(x, y, Math.min(band, 0.022 * m * step + 2.2 * unit * Math.min(1, strength * 2)));
    const q =
      line ??
      fairCurve(x, y, step, {
        band,
        trust: lerp(6, 40, strength),
        longest,
        shortest: Math.max(6 * unit, 4 * step),
        closed: ring,
        pinStart: pinStart || !closed,
        pinEnd: pinEnd || !closed,
      });
    for (let i = 0; i < m; i++) {
      const j = (a + i) % n;
      outX[j] = q.x[i]!;
      outY[j] = q.y[i]!;
    }
  }

  // Soft limit: small moves pass untouched, large ones level off at the maximum.
  const cap = Math.max(0.01, p.maxDisplacement);
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(outX[i]! - s.x[i]!, outY[i]! - s.y[i]!);
    if (d <= cap * 0.6) continue;
    const k = (cap * (0.6 + 0.4 * Math.tanh((d / cap - 0.6) / 0.4))) / d;
    outX[i] = s.x[i]! + (outX[i]! - s.x[i]!) * k;
    outY[i] = s.y[i]! + (outY[i]! - s.y[i]!) * k;
  }
  return { x: outX, y: outY };
}

/** A side that only trembles around a straight line was meant to be one. */
function straighten(x: Float64Array, y: Float64Array, limit: number): { x: Float64Array; y: Float64Array } | null {
  const m = x.length,
    dx = x[m - 1]! - x[0]!,
    dy = y[m - 1]! - y[0]!,
    l = Math.hypot(dx, dy);
  if (l < limit * 6) return null;
  for (let i = 1; i < m - 1; i++) if (Math.abs((x[i]! - x[0]!) * dy - (y[i]! - y[0]!) * dx) / l > limit) return null;
  return { x: x.map((_, i) => x[0]! + (dx * i) / (m - 1)), y: y.map((_, i) => y[0]! + (dy * i) / (m - 1)) };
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

function measure(before: Samples, after: Samples, corners: number[], reach: number, p: RefineParams, applied: number, round?: Round): RefineMetrics {
  let max = 0,
    sum = 0;
  for (let i = 0; i < before.n; i++) {
    const d = round
      ? Math.abs(Math.hypot(before.x[i]! - round.x, before.y[i]! - round.y) - round.r)
      : Math.hypot(after.x[i]! - before.x[i]!, after.y[i]! - before.y[i]!);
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
