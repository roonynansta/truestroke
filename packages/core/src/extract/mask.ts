import type { Gray } from '../types';

export interface InkThresholds {
  /** Darkness that is certainly ink. */
  high: number;
  /** Darkness that is ink when it touches ink. */
  low: number;
  /** Contrast against the surroundings that is certainly a line, however pale. */
  lineHigh: number;
  /** Contrast that is a line when it touches one. */
  lineLow: number;
}

/**
 * Hysteresis over darkness and local contrast together.
 *
 * Darkness alone loses pale lines on a page that also has bold ones; local contrast alone hollows
 * out filled areas. A pixel starts a region if either measure is high, and extends one if it is
 * moderately dark and not a valley between two lines, or has some contrast.
 */
export function hysteresis(ink: Gray, local: Float32Array, t: InkThresholds): Uint8Array {
  const { width: w, height: h, data: d } = ink;
  const out = new Uint8Array(w * h);
  const stack: number[] = [];
  const weak = (i: number) => {
    const c = d[i]! - local[i]!;
    return d[i]! >= t.high || c >= t.lineLow || (d[i]! >= t.low && c >= 0);
  };
  for (let i = 0; i < d.length; i++)
    if (!out[i] && (d[i]! >= t.high || d[i]! - local[i]! >= t.lineHigh)) {
      out[i] = 1;
      stack.push(i);
      while (stack.length) {
        const j = stack.pop()!;
        const x = j % w;
        const y0 = j >= w ? -1 : 0,
          y1 = j < w * (h - 1) ? 1 : 0;
        const x0 = x > 0 ? -1 : 0,
          x1 = x < w - 1 ? 1 : 0;
        for (let dy = y0; dy <= y1; dy++)
          for (let dx = x0; dx <= x1; dx++) {
            const k = j + dy * w + dx;
            if (!out[k] && weak(k)) {
              out[k] = 1;
              stack.push(k);
            }
          }
      }
    }
  return out;
}

export interface Components {
  /** 0 for background, otherwise component number. */
  labels: Int32Array;
  count: number;
  area: Int32Array;
  /** Longer side of the bounding box. */
  extent: Int32Array;
  /** Highest ink value in the component. */
  peak: Uint8Array;
}

/** Labels connected regions of pixels equal to `value`. */
export function components(mask: Uint8Array, w: number, h: number, value = 1, ink?: Uint8Array, eight = true): Components {
  const labels = new Int32Array(w * h);
  const area: number[] = [0],
    extent: number[] = [0],
    peak: number[] = [0];
  const stack: number[] = [];
  let count = 0;
  for (let s = 0; s < mask.length; s++) {
    if (labels[s] || mask[s] !== value) continue;
    const id = ++count;
    let n = 0,
      minX = w,
      maxX = 0,
      minY = h,
      maxY = 0,
      top = 0;
    labels[s] = id;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w,
        y = (i / w) | 0;
      n++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (ink && ink[i]! > top) top = ink[i]!;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w || (!eight && dx && dy)) continue;
          const k = yy * w + xx;
          if (!labels[k] && mask[k] === value) {
            labels[k] = id;
            stack.push(k);
          }
        }
      }
    }
    area.push(n);
    extent.push(Math.max(maxX - minX, maxY - minY) + 1);
    peak.push(top);
  }
  return { labels, count, area: Int32Array.from(area), extent: Int32Array.from(extent), peak: Uint8Array.from(peak) };
}

/** Removes specks: small regions, and slightly larger ones that are also faint and compact. */
export function removeSpecks(mask: Uint8Array, ink: Gray, minArea: number, high: number): number {
  const { width: w, height: h } = ink;
  const c = components(mask, w, h, 1, ink.data);
  let removed = 0;
  const drop = new Uint8Array(c.count + 1);
  for (let i = 1; i <= c.count; i++) {
    const compact = c.area[i]! > c.extent[i]! * c.extent[i]! * 0.3;
    const faint = c.peak[i]! < high * 1.25;
    if (c.area[i]! < minArea || (faint && compact && c.area[i]! < minArea * 4)) {
      drop[i] = 1;
      removed++;
    }
  }
  for (let i = 0; i < mask.length; i++) if (drop[c.labels[i]!]) mask[i] = 0;
  return removed;
}

/** Fills pinholes left by pencil grain. They would otherwise turn into loops in the skeleton. */
export function fillPinholes(mask: Uint8Array, w: number, h: number, maxArea: number): void {
  if (maxArea < 1) return;
  const c = components(mask, w, h, 0, undefined, false);
  for (let i = 0; i < mask.length; i++) {
    const l = c.labels[i]!;
    if (l && c.area[l]! <= maxArea) mask[i] = 1;
  }
}

/**
 * Exact Euclidean distance from every set pixel to the nearest unset pixel
 * (Felzenszwalb & Huttenlocher). `edgeIsUnset` says whether the world outside the picture counts.
 */
export function distanceTransform(mask: Uint8Array, w: number, h: number, edgeIsUnset = true): Float32Array {
  const INF = 1e12;
  const outside = edgeIsUnset ? 0 : 1e5;
  const f = new Float32Array(w * h);
  for (let x = 0; x < w; x++) {
    let run = outside;
    for (let y = 0; y < h; y++) {
      const i = y * w + x;
      run = mask[i] ? run + 1 : 0;
      f[i] = run;
    }
    run = outside;
    for (let y = h - 1; y >= 0; y--) {
      const i = y * w + x;
      run = mask[i] ? run + 1 : 0;
      if (run < f[i]!) f[i] = run;
    }
  }
  const v = new Int32Array(w + 2),
    z = new Float64Array(w + 3),
    g = new Float64Array(w + 2);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let any = false;
    g[0] = g[w + 1] = outside * outside;
    for (let x = 0; x < w; x++) {
      const d = f[row + x]!;
      g[x + 1] = d * d;
      if (d) any = true;
    }
    if (!any) continue;
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < w + 2; q++) {
      let s: number;
      for (;;) {
        const p = v[k]!;
        s = (g[q]! + q * q - (g[p]! + p * p)) / (2 * q - 2 * p);
        if (s <= z[k]! && k > 0) k--;
        else break;
      }
      if (s <= z[k]!) {
        v[k] = q;
      } else {
        k++;
        v[k] = q;
        z[k] = s;
      }
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < w + 2; q++) {
      while (z[k + 1]! < q) k++;
      const p = v[k]!;
      if (q > 0 && q <= w) f[row + q - 1] = Math.sqrt((q - p) * (q - p) + g[p]!);
    }
  }
  return f;
}
