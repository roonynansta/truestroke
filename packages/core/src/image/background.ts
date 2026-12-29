import type { Gray } from '../types';
import { clamp } from '../math';
import { boxBlur } from './ops';

export interface Background {
  cols: number;
  rows: number;
  cell: number;
  data: Float32Array;
  /** Brightness of the best-lit paper, 0..255. */
  paper: number;
}

/**
 * Estimates how bright blank paper would be at every place in the photograph.
 *
 * Each cell takes a high percentile of its pixels, so thin lines do not count. Cells far darker
 * than the brightest paper nearby are filled-in artwork, not shadow, and are bridged from their
 * surroundings. A small closing and a blur then remove the grid.
 */
export function estimateBackground(src: Gray, cells = 96): Background {
  const { width: w, height: h, data } = src;
  const cell = Math.max(4, Math.ceil(Math.max(w, h) / cells));
  const cols = Math.ceil(w / cell);
  const rows = Math.ceil(h / cell);
  const grid = new Float32Array(cols * rows);
  const hist = new Uint16Array(256);
  for (let cy = 0; cy < rows; cy++)
    for (let cx = 0; cx < cols; cx++) {
      hist.fill(0);
      const x1 = Math.min(w, (cx + 1) * cell);
      const y1 = Math.min(h, (cy + 1) * cell);
      let n = 0;
      const step = cell > 16 ? 2 : 1;
      for (let y = cy * cell; y < y1; y += step)
        for (let x = cx * cell; x < x1; x += step) {
          hist[data[y * w + x]!]!++;
          n++;
        }
      let acc = 0,
        v = 255;
      for (; v > 0; v--) {
        acc += hist[v]!;
        if (acc >= n * 0.2) break;
      }
      grid[cy * cols + cx] = v;
    }
  bridgeSolids(grid, cols, rows);
  const closed = morph(morph(grid, cols, rows, 2, Math.max), cols, rows, 2, Math.min);
  const smooth = boxBlur(boxBlur(closed, cols, rows, 1), cols, rows, 1);
  const paper = Float32Array.from(smooth).sort()[Math.floor(smooth.length * 0.9)]!;
  return { cols, rows, cell, data: smooth, paper };
}

/** Shadows rarely take away more than half the light; ink takes nearly all of it. */
const SOLID = 0.45;

function bridgeSolids(grid: Float32Array, cols: number, rows: number): void {
  const reach = Math.max(6, Math.round(Math.max(cols, rows) / 5));
  const bright = morph(grid, cols, rows, reach, Math.max);
  const known = new Float32Array(grid.length);
  let missing = 0;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i]! >= bright[i]! * SOLID) known[i] = 1;
    else missing++;
  }
  if (!missing || missing > grid.length * 0.7) return;
  // The rim of a solid is half ink, so its immediate neighbours are not trusted either.
  const safe = morph(known, cols, rows, 1, Math.min);
  const value = grid.map((v, i) => v * safe[i]!);
  for (let r = 2; missing > 0 && r < Math.max(cols, rows) * 2; r *= 2) {
    const num = boxBlur(value, cols, rows, Math.min(r, 200)),
      den = boxBlur(safe, cols, rows, Math.min(r, 200));
    for (let i = 0; i < grid.length; i++)
      if (!known[i] && den[i]! > 0.02) {
        grid[i] = num[i]! / den[i]!;
        known[i] = 1;
        missing--;
      }
  }
}

function morph(src: Float32Array, w: number, h: number, r: number, pick: (a: number, b: number) => number): Float32Array {
  const pass = (from: Float32Array, dx: number, dy: number) => {
    const out = new Float32Array(from.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let v = from[y * w + x]!;
        for (let k = -r; k <= r; k++) v = pick(v, from[clamp(y + k * dy, 0, h - 1) * w + clamp(x + k * dx, 0, w - 1)]!);
        out[y * w + x] = v;
      }
    return out;
  };
  return pass(pass(src, 1, 0), 0, 1);
}

/** Calls `fn` with the bilinearly interpolated background for each pixel, row by row. */
export function forEachBackground(bg: Background, w: number, h: number, fn: (index: number, value: number) => void): void {
  const { cols, rows, cell, data } = bg;
  const xi = new Int32Array(w);
  const xf = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const g = clamp((x + 0.5) / cell - 0.5, 0, cols - 1);
    xi[x] = Math.min(Math.floor(g), Math.max(0, cols - 2));
    xf[x] = g - xi[x]!;
  }
  const right = cols > 1 ? 1 : 0;
  for (let y = 0; y < h; y++) {
    const g = clamp((y + 0.5) / cell - 0.5, 0, rows - 1);
    const y0 = Math.min(Math.floor(g), Math.max(0, rows - 2));
    const fy = g - y0;
    const a = y0 * cols;
    const b = (rows > 1 ? y0 + 1 : y0) * cols;
    for (let x = 0; x < w; x++) {
      const i = xi[x]!;
      const f = xf[x]!;
      const top = data[a + i]! * (1 - f) + data[a + i + right]! * f;
      const bot = data[b + i]! * (1 - f) + data[b + i + right]! * f;
      fn(y * w + x, top * (1 - fy) + bot * fy);
    }
  }
}
