import type { Point } from './types';

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (lo: number, hi: number, v: number): number => {
  const t = clamp((v - lo) / (hi - lo || 1e-9), 0, 1);
  return t * t * (3 - 2 * t);
};
export const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
export const round2 = (v: number): number => Math.round(v * 100) / 100;

export function median(values: ArrayLike<number>): number {
  if (values.length === 0) return 0;
  const sorted = Float64Array.from(values).sort();
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Smallest unsigned angle between two directions, in radians (0..PI). */
export function angleBetween(ax: number, ay: number, bx: number, by: number): number {
  return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
}

let counter = 0;
/** Short, collision-resistant id. Uses crypto when present, so ids survive merging projects. */
export function createId(prefix = 'o'): string {
  counter = (counter + 1) % 0xffffff;
  const c = globalThis.crypto;
  const rand = c?.getRandomValues ? Array.from(c.getRandomValues(new Uint32Array(2)), (n) => n.toString(36)).join('') : Math.random().toString(36).slice(2);
  return `${prefix}_${rand}${counter.toString(36)}`;
}
