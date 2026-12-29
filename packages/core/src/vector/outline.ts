import type { Path } from '../stroke/bezier';
import { flatOf } from './object';

/**
 * Outline polygon of a variable-width stroke with round caps and joins: closed loops of flat
 * [x, y, ...] points. Fill with the non-zero rule. Closed strokes give an outer and an inner loop.
 */
export function strokeOutline(p: Path): number[][] {
  const f = dedupe(flatOf(p));
  const n = f.length / 3;
  if (n === 0) return [];
  if (n === 1) return [circle(f[0]!, f[1]!, Math.max(0.05, f[2]! / 2))];
  const left: number[] = [],
    right: number[] = [];
  const dir = (i: number, j: number) => {
    const dx = f[j * 3]! - f[i * 3]!,
      dy = f[j * 3 + 1]! - f[i * 3 + 1]!,
      l = Math.hypot(dx, dy) || 1;
    return { x: dx / l, y: dy / l };
  };
  for (let i = 0; i < n; i++) {
    const x = f[i * 3]!,
      y = f[i * 3 + 1]!,
      r = Math.max(0.05, f[i * 3 + 2]! / 2);
    const a = i > 0 ? dir(i - 1, i) : p.closed ? dir(n - 1, 0) : null;
    const b = i < n - 1 ? dir(i, i + 1) : p.closed ? dir(n - 1, 0) : null;
    const u = a ?? b!,
      v = b ?? a!;
    const turn = Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y);
    if (Math.abs(turn) < 0.35) {
      let mx = u.x + v.x,
        my = u.y + v.y;
      const l = Math.hypot(mx, my) || 1;
      mx /= l;
      my /= l;
      left.push(x + my * r, y - mx * r);
      right.push(x - my * r, y + mx * r);
    } else {
      // Round the outer side of a sharp turn; the inner side simply meets.
      const steps = Math.max(1, Math.ceil(Math.abs(turn) / 0.35));
      for (let k = 0; k <= steps; k++) {
        const t = (turn * k) / steps,
          c = Math.cos(t),
          s = Math.sin(t);
        const dx = u.x * c - u.y * s,
          dy = u.x * s + u.y * c;
        if (turn < 0) {
          right.push(x - dy * r, y + dx * r);
          if (k === 0 || k === steps) left.push(x + dy * r, y - dx * r);
        } else {
          left.push(x + dy * r, y - dx * r);
          if (k === 0 || k === steps) right.push(x - dy * r, y + dx * r);
        }
      }
    }
  }
  if (p.closed) return [left, reversePairs(right)];
  const cap = (i: number, d: { x: number; y: number }): number[] => {
    const x = f[i * 3]!,
      y = f[i * 3 + 1]!,
      r = Math.max(0.05, f[i * 3 + 2]! / 2);
    const from = Math.atan2(-d.x, d.y),
      steps = Math.max(4, Math.min(16, Math.ceil(r * 1.5) + 3)),
      out: number[] = [];
    for (let k = 1; k < steps; k++) {
      const a = from + (Math.PI * k) / steps;
      out.push(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    return out;
  };
  const back = dir(1, 0);
  return [[...left, ...cap(n - 1, dir(n - 2, n - 1)), ...reversePairs(right), ...cap(0, back)]];
}

function dedupe(f: number[]): number[] {
  const out = [f[0]!, f[1]!, f[2]!];
  for (let i = 3; i < f.length; i += 3)
    if (Math.hypot(f[i]! - out[out.length - 3]!, f[i + 1]! - out[out.length - 2]!) > 0.02) out.push(f[i]!, f[i + 1]!, f[i + 2]!);
  return out;
}

function reversePairs(p: number[]): number[] {
  const out: number[] = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i]!, p[i + 1]!);
  return out;
}

function circle(x: number, y: number, r: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < 20; k++) out.push(x + Math.cos((k * Math.PI) / 10) * r, y + Math.sin((k * Math.PI) / 10) * r);
  return out;
}
