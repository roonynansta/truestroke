import type { Gray, Raster } from '../types';
import { clamp } from '../math';

export function createRaster(width: number, height: number, fill?: [number, number, number, number]): Raster {
  const data = new Uint8ClampedArray(width * height * 4);
  if (fill) for (let i = 0; i < data.length; i += 4) data.set(fill, i);
  return { width, height, data };
}

/** Rec. 601 luminance. Transparent pixels are treated as sitting on white paper. */
export function toGray(src: Raster): Gray {
  const n = src.width * src.height;
  const out = new Uint8Array(n);
  const d = src.data;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const l = (d[p]! * 77 + d[p + 1]! * 150 + d[p + 2]! * 29) >> 8;
    const a = d[p + 3]!;
    out[i] = a === 255 ? l : (l * a + 255 * (255 - a)) / 255;
  }
  return { width: src.width, height: src.height, data: out };
}

export function grayToRaster(src: Gray): Raster {
  const out = new Uint8ClampedArray(src.data.length * 4);
  for (let i = 0, p = 0; i < src.data.length; i++, p += 4) {
    out[p] = out[p + 1] = out[p + 2] = src.data[i]!;
    out[p + 3] = 255;
  }
  return { width: src.width, height: src.height, data: out };
}

/** Area-averaging downscale (box filter). Returns the source unchanged when it already fits. */
export function fitRaster(src: Raster, maxSide: number): Raster {
  const long = Math.max(src.width, src.height);
  if (long <= maxSide) return src;
  return resizeRaster(src, Math.max(1, Math.round((src.width * maxSide) / long)), Math.max(1, Math.round((src.height * maxSide) / long)));
}

export function resizeRaster(src: Raster, w: number, h: number): Raster {
  const out = createRaster(w, h);
  const sx = src.width / w;
  const sy = src.height / h;
  const s = src.data;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.min(src.height, Math.max(y0 + 1, Math.floor((y + 1) * sy)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.min(src.width, Math.max(x0 + 1, Math.floor((x + 1) * sx)));
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let yy = y0; yy < y1; yy++) {
        let p = (yy * src.width + x0) * 4;
        for (let xx = x0; xx < x1; xx++, p += 4) {
          r += s[p]!;
          g += s[p + 1]!;
          b += s[p + 2]!;
          a += s[p + 3]!;
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * w + x) * 4;
      out.data[o] = r / n;
      out.data[o + 1] = g / n;
      out.data[o + 2] = b / n;
      out.data[o + 3] = a / n;
    }
  }
  return out;
}

/** Rotate by quarter turns clockwise. */
export function rotateQuarter(src: Raster, turns: number): Raster {
  const t = ((turns % 4) + 4) % 4;
  if (t === 0) return src;
  const { width: w, height: h } = src;
  const out = createRaster(t === 2 ? w : h, t === 2 ? h : w);
  const from = new Uint32Array(src.data.buffer, src.data.byteOffset, w * h);
  const to = new Uint32Array(out.data.buffer);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const nx = t === 1 ? h - 1 - y : t === 2 ? w - 1 - x : y;
      const ny = t === 1 ? x : t === 2 ? h - 1 - y : w - 1 - x;
      to[ny * out.width + nx] = from[y * w + x]!;
    }
  return out;
}

/** Separable box blur of a float field with clamped edges, O(n) for any radius. */
export function boxBlur(src: Float32Array, w: number, h: number, r: number, out = new Float32Array(src.length)): Float32Array {
  if (r < 1) {
    out.set(src);
    return out;
  }
  const tmp = new Float32Array(src.length);
  const norm = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = src[row]! * (r + 1);
    for (let x = 1; x <= r; x++) sum += src[row + Math.min(x, w - 1)]!;
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum * norm;
      sum += src[row + (x + r + 1 < w ? x + r + 1 : w - 1)]! - src[row + (x - r > 0 ? x - r : 0)]!;
    }
  }
  const acc = new Float32Array(w);
  for (let y = -r; y <= r; y++) {
    const row = clamp(y, 0, h - 1) * w;
    for (let x = 0; x < w; x++) acc[x]! += tmp[row + x]!;
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const add = Math.min(y + r + 1, h - 1) * w;
    const sub = Math.max(y - r, 0) * w;
    for (let x = 0; x < w; x++) {
      out[row + x] = acc[x]! * norm;
      acc[x]! += tmp[add + x]! - tmp[sub + x]!;
    }
  }
  return out;
}

/** Gaussian blur of an 8-bit image with a small separable kernel. */
export function gaussianBlur(src: Gray, sigma: number): Gray {
  if (sigma < 0.3) return src;
  const r = Math.max(1, Math.ceil(sigma * 2.6));
  const k = new Float32Array(2 * r + 1);
  let total = 0;
  for (let i = -r; i <= r; i++) total += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i]! /= total;
  const { width: w, height: h, data } = src;
  const tmp = new Float32Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      if (x >= r && x < w - r) for (let i = -r; i <= r; i++) s += data[row + x + i]! * k[i + r]!;
      else for (let i = -r; i <= r; i++) s += data[row + clamp(x + i, 0, w - 1)]! * k[i + r]!;
      tmp[row + x] = s;
    }
  }
  const acc = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    acc.fill(0);
    for (let i = -r; i <= r; i++) {
      const row = clamp(y + i, 0, h - 1) * w;
      const kv = k[i + r]!;
      for (let x = 0; x < w; x++) acc[x]! += tmp[row + x]! * kv;
    }
    const row = y * w;
    for (let x = 0; x < w; x++) out[row + x] = acc[x]! + 0.5;
  }
  return { width: w, height: h, data: out };
}

/**
 * Removes single-pixel camera noise without breaking hairlines. A pixel is only pulled towards its
 * neighbours when no direction through it continues the mark.
 */
export function despeckle(src: Gray): Gray {
  const { width: w, height: h, data: d } = src;
  const out = new Uint8Array(d);
  const dirs = [1, w - 1, w, w + 1];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x,
        c = d[i]!;
      // Between its neighbours left and right, or above and below, it is no speck.
      const l = d[i - 1]!,
        r = d[i + 1]!,
        u = d[i - w]!,
        n = d[i + w]!;
      if ((l < c || r < c || u < c || n < c) && (l > c || r > c || u > c || n > c)) continue;
      let lo = 255,
        hi = 0,
        darker = true,
        lighter = true;
      for (const o of dirs) {
        const a = d[i - o]!,
          b = d[i + o]!;
        // Median of the three pixels along this direction.
        const m = Math.max(Math.min(a, b), Math.min(c, Math.max(a, b)));
        if (m < lo) lo = m;
        if (m > hi) hi = m;
        if (a < c || b < c) darker = false;
        if (a > c || b > c) lighter = false;
      }
      if (darker) out[i] = lo;
      else if (lighter) out[i] = hi;
    }
  return { width: w, height: h, data: out };
}

/**
 * Self-guided filter (He et al.): edge-preserving smoothing in O(n).
 * `eps` is the variance (in 0..255 units squared) below which detail is treated as texture.
 */
export function guidedFilter(src: Float32Array, w: number, h: number, r: number, eps: number): Float32Array {
  const mean = boxBlur(src, w, h, r);
  const sq = new Float32Array(src.length);
  for (let i = 0; i < sq.length; i++) sq[i] = src[i]! * src[i]!;
  const a = boxBlur(sq, w, h, r, sq.slice());
  const b = new Float32Array(src.length);
  for (let i = 0; i < a.length; i++) {
    const variance = Math.max(0, a[i]! - mean[i]! * mean[i]!);
    const ai = variance / (variance + eps);
    a[i] = ai;
    b[i] = mean[i]! * (1 - ai);
  }
  const ma = boxBlur(a, w, h, r);
  const mb = boxBlur(b, w, h, r);
  for (let i = 0; i < ma.length; i++) ma[i] = ma[i]! * src[i]! + mb[i]!;
  return ma;
}

export function histogram(src: ArrayLike<number>): Uint32Array {
  const h = new Uint32Array(256);
  for (let i = 0; i < src.length; i++) h[src[i]!]!++;
  return h;
}

/** Otsu's threshold over bins [from, 255]. */
export function otsu(hist: ArrayLike<number>, from = 0): number {
  let total = 0,
    sum = 0;
  for (let i = from; i < 256; i++) {
    total += hist[i]!;
    sum += i * hist[i]!;
  }
  if (!total) return 128;
  let wB = 0,
    sumB = 0,
    best = -1,
    first = from,
    last = from;
  for (let t = from; t < 256; t++) {
    wB += hist[t]!;
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t]!;
    const d = sumB / wB - (sum - sumB) / wF;
    const v = wB * wF * d * d;
    if (v > best * (1 + 1e-9)) {
      best = v;
      first = last = t;
    } else if (v >= best * (1 - 1e-9)) last = t;
  }
  return (first + last) >> 1;
}

export function percentile(hist: ArrayLike<number>, q: number): number {
  let total = 0;
  for (let i = 0; i < 256; i++) total += hist[i]!;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i]!;
    if (acc >= total * q) return i;
  }
  return 255;
}
