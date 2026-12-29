import { clamp, median } from '../math';

/** Dense line samples with even spacing, held as separate arrays for speed. */
export interface Samples {
  x: Float64Array;
  y: Float64Array;
  w: Float64Array;
  n: number;
  closed: boolean;
  /** Distance between neighbours. */
  step: number;
}

export function flatLength(p: ArrayLike<number>, closed: boolean, stride = 3): number {
  let l = 0;
  for (let i = stride; i < p.length; i += stride) l += Math.hypot(p[i]! - p[i - stride]!, p[i + 1]! - p[i - stride + 1]!);
  if (closed && p.length > stride) l += Math.hypot(p[0]! - p[p.length - stride]!, p[1]! - p[p.length - stride + 1]!);
  return l;
}

/** Resamples flat [x, y, w, ...] data at even arc-length steps close to `spacing`. */
export function resample(p: ArrayLike<number>, closed: boolean, spacing: number): Samples {
  const total = flatLength(p, closed);
  const segs = Math.max(closed ? 6 : 1, Math.round(total / spacing));
  const n = closed ? segs : segs + 1;
  const step = total / segs;
  const x = new Float64Array(n),
    y = new Float64Array(n),
    w = new Float64Array(n);
  const count = p.length / 3;
  let seg = 0,
    acc = 0;
  const end = (i: number) => ((i + 1) % count) * 3;
  let len = Math.hypot(p[end(0)]! - p[0]!, p[end(0) + 1]! - p[1]!);
  const last = closed ? count - 1 : count - 2;
  for (let i = 0; i < n; i++) {
    const want = i * step;
    while (acc + len < want - 1e-9 && seg < last) {
      acc += len;
      seg++;
      len = Math.hypot(p[end(seg)]! - p[seg * 3]!, p[end(seg) + 1]! - p[seg * 3 + 1]!);
    }
    const t = len ? clamp((want - acc) / len, 0, 1) : 0;
    const a = seg * 3,
      b = end(seg);
    x[i] = p[a]! + (p[b]! - p[a]!) * t;
    y[i] = p[a + 1]! + (p[b + 1]! - p[a + 1]!) * t;
    w[i] = p[a + 2]! + (p[b + 2]! - p[a + 2]!) * t;
  }
  return { x, y, w, n, closed, step };
}

/**
 * Gaussian smoothing of `v` where every sample may have its own radius (in samples).
 * Open ends are extended by point reflection, which keeps the end points exactly in place.
 */
export function smoothVar(v: Float64Array, sigma: Float64Array | number, closed: boolean, from = 0, to = v.length - 1): Float64Array {
  const out = v.slice();
  const n = to - from + 1;
  const get = (i: number): number => {
    if (closed) return v[from + ((((i - from) % n) + n) % n)]!;
    if (i < from) return 2 * v[from]! - v[Math.min(to, 2 * from - i)]!;
    if (i > to) return 2 * v[to]! - v[Math.max(from, 2 * to - i)]!;
    return v[i]!;
  };
  for (let i = from; i <= to; i++) {
    let s = typeof sigma === 'number' ? sigma : sigma[i]!;
    // Never look further than the piece itself, or reflection would fold it over.
    s = Math.min(s, n / 3);
    if (s < 0.2) continue;
    const r = Math.min(Math.ceil(s * 2.8), n - 1);
    const q = -1 / (2 * s * s);
    let sum = v[i]!,
      total = 1;
    for (let k = 1; k <= r; k++) {
      const g = Math.exp(k * k * q);
      sum += g * (get(i - k) + get(i + k));
      total += 2 * g;
    }
    out[i] = sum / total;
  }
  return out;
}

export function smoothWidths(w: Float64Array, closed: boolean, sigma: number): Float64Array {
  const n = w.length;
  const med = new Float64Array(n);
  const buf: number[] = [];
  for (let i = 0; i < n; i++) {
    buf.length = 0;
    for (let k = -3; k <= 3; k++) buf.push(w[closed ? (((i + k) % n) + n) % n : clamp(i + k, 0, n - 1)]!);
    med[i] = median(buf);
  }
  // Widths use clamped ends: reflecting them could go negative.
  const out = new Float64Array(n);
  const r = Math.ceil(sigma * 2.5);
  for (let i = 0; i < n; i++) {
    let s = 0,
      t = 0;
    for (let k = -r; k <= r; k++) {
      const g = Math.exp(-(k * k) / (2 * sigma * sigma));
      s += g * med[closed ? (((i + k) % n) + n) % n : clamp(i + k, 0, n - 1)]!;
      t += g;
    }
    out[i] = s / t;
  }
  return out;
}

/** Ramer-Douglas-Peucker on flat [x, y, w, ...] data. */
export function simplifyRdp(p: number[], tolerance: number): number[] {
  const n = p.length / 3;
  if (n < 3) return p.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = p[a * 3]!,
      ay = p[a * 3 + 1]!;
    const dx = p[b * 3]! - ax,
      dy = p[b * 3 + 1]! - ay;
    const l2 = dx * dx + dy * dy;
    let far = tolerance,
      at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = p[i * 3]! - ax,
        py = p[i * 3 + 1]! - ay;
      const t = l2 ? clamp((px * dx + py * dy) / l2, 0, 1) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > far) {
        far = d;
        at = i;
      }
    }
    if (at >= 0) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
  return out;
}
