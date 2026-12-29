import type { Rect } from '../types';
import type { Samples } from './polyline';

/**
 * A point on an editable curve. `in` and `out` are the Bezier handles, stored relative to the
 * point, and `w` is the line width here. Widths between nodes blend linearly.
 */
export interface PathNode {
  x: number;
  y: number;
  w: number;
  inX: number;
  inY: number;
  outX: number;
  outY: number;
  /** Handles move independently when true. */
  corner: boolean;
}

export interface Path {
  nodes: PathNode[];
  closed: boolean;
}

export const node = (x: number, y: number, w: number, corner = false): PathNode => ({ x, y, w, inX: 0, inY: 0, outX: 0, outY: 0, corner });

interface Vec {
  x: number;
  y: number;
}

/**
 * Fits cubic Beziers to evenly spaced samples (Schneider's method), splitting where the position
 * or the line width strays from the samples. `breaks` are indices that must stay sharp nodes.
 */
export function fitPath(s: Samples, breaks: number[], tolerance: number, widthTolerance = 0.3): Path {
  const { n, closed } = s;
  if (n === 1) return { nodes: [node(s.x[0]!, s.y[0]!, s.w[0]!)], closed: false };
  const cuts = [...new Set(breaks)].filter((b) => b >= 0 && b < n && (closed || (b > 0 && b < n - 1))).sort((a, b) => a - b);
  const nodes: PathNode[] = [];
  const at = (i: number) => (closed ? ((i % n) + n) % n : i);
  const X = (i: number) => s.x[at(i)]!,
    Y = (i: number) => s.y[at(i)]!,
    W = (i: number) => s.w[at(i)]!;
  const span = Math.max(1, Math.round(3 / s.step));
  const tangent = (i: number, lo: number, hi: number): Vec => {
    const a = Math.max(lo, i - span),
      b = Math.min(hi, i + span);
    const dx = X(b) - X(a),
      dy = Y(b) - Y(a),
      l = Math.hypot(dx, dy) || 1;
    return { x: dx / l, y: dy / l };
  };

  const fit = (a: number, b: number, ta: Vec, tb: Vec, lo: number, hi: number, depth: number) => {
    const m = b - a;
    const chord = Math.hypot(X(b) - X(a), Y(b) - Y(a));
    const from = nodes[nodes.length - 1]!;
    if (m <= 1) {
      append(from, b, ta, tb, chord / 3, chord / 3);
      return;
    }
    const u = new Float64Array(m + 1);
    for (let i = 0; i <= m; i++) u[i] = i / m;
    let best: { al: number; be: number; err: number; at: number; werr: number; wat: number } | null = null;
    for (let round = 0; round < 4; round++) {
      const { al, be } = solve(a, b, ta, tb, u, chord);
      const c1 = { x: X(a) + ta.x * al, y: Y(a) + ta.y * al };
      const c2 = { x: X(b) - tb.x * be, y: Y(b) - tb.y * be };
      let err = 0,
        where = a + (m >> 1),
        werr = 0,
        wat = where;
      for (let i = 1; i < m; i++) {
        const p = cubic(X(a), Y(a), c1.x, c1.y, c2.x, c2.y, X(b), Y(b), u[i]!);
        const e = Math.hypot(p.x - X(a + i), p.y - Y(a + i));
        if (e > err) {
          err = e;
          where = a + i;
        }
        const w = Math.abs(W(a) + (W(b) - W(a)) * u[i]! - W(a + i));
        if (w > werr) {
          werr = w;
          wat = a + i;
        }
      }
      if (!best || err < best.err) best = { al, be, err, at: where, werr, wat };
      if (err <= tolerance || err > tolerance * 6) break;
      reparam(a, b, c1, c2, u);
    }
    const r = best!;
    const wOk = r.werr <= Math.max(widthTolerance, W(a) * 0.16, W(b) * 0.16) || m * s.step < W(a) * 2;
    if ((r.err <= tolerance && wOk) || depth > 24) {
      append(from, b, ta, tb, r.al, r.be);
      return;
    }
    const cut = Math.min(b - 1, Math.max(a + 1, r.err > tolerance ? r.at : r.wat));
    const tm = tangent(cut, lo, hi);
    fit(a, cut, ta, tm, lo, hi, depth + 1);
    fit(cut, b, tm, tb, lo, hi, depth + 1);
  };

  const append = (from: PathNode, b: number, ta: Vec, tb: Vec, al: number, be: number) => {
    from.outX = ta.x * al;
    from.outY = ta.y * al;
    const next = node(X(b), Y(b), W(b));
    next.inX = -tb.x * be;
    next.inY = -tb.y * be;
    nodes.push(next);
  };

  /** Least-squares handle lengths. */
  const solve = (a: number, b: number, ta: Vec, tb: Vec, u: Float64Array, chord: number) => {
    let c00 = 0,
      c01 = 0,
      c11 = 0,
      x0 = 0,
      x1 = 0;
    const m = b - a;
    for (let i = 0; i <= m; i++) {
      const t = u[i]!,
        v = 1 - t;
      const b0 = v * v * v,
        b1 = 3 * t * v * v,
        b2 = 3 * t * t * v,
        b3 = t * t * t;
      const a0x = ta.x * b1,
        a0y = ta.y * b1,
        a1x = -tb.x * b2,
        a1y = -tb.y * b2;
      c00 += a0x * a0x + a0y * a0y;
      c01 += a0x * a1x + a0y * a1y;
      c11 += a1x * a1x + a1y * a1y;
      const dx = X(a + i) - (X(a) * (b0 + b1) + X(b) * (b2 + b3));
      const dy = Y(a + i) - (Y(a) * (b0 + b1) + Y(b) * (b2 + b3));
      x0 += a0x * dx + a0y * dy;
      x1 += a1x * dx + a1y * dy;
    }
    const det = c00 * c11 - c01 * c01;
    let al = det ? (x0 * c11 - x1 * c01) / det : 0;
    let be = det ? (c00 * x1 - c01 * x0) / det : 0;
    const arc = m * s.step;
    if (!(al > arc * 0.02 && be > arc * 0.02 && al < arc * 1.5 && be < arc * 1.5)) al = be = chord / 3;
    return { al, be };
  };

  const reparam = (a: number, b: number, c1: Vec, c2: Vec, u: Float64Array) => {
    const p0 = { x: X(a), y: Y(a) },
      p3 = { x: X(b), y: Y(b) };
    for (let i = 1; i < u.length - 1; i++) {
      const t = u[i]!,
        v = 1 - t;
      const p = cubic(p0.x, p0.y, c1.x, c1.y, c2.x, c2.y, p3.x, p3.y, t);
      const d1x = 3 * (v * v * (c1.x - p0.x) + 2 * v * t * (c2.x - c1.x) + t * t * (p3.x - c2.x));
      const d1y = 3 * (v * v * (c1.y - p0.y) + 2 * v * t * (c2.y - c1.y) + t * t * (p3.y - c2.y));
      const d2x = 6 * (v * (c2.x - 2 * c1.x + p0.x) + t * (p3.x - 2 * c2.x + c1.x));
      const d2y = 6 * (v * (c2.y - 2 * c1.y + p0.y) + t * (p3.y - 2 * c2.y + c1.y));
      const ex = p.x - X(a + i),
        ey = p.y - Y(a + i);
      const den = d1x * d1x + d1y * d1y + ex * d2x + ey * d2y;
      if (den) u[i] = Math.min(1, Math.max(0, t - (ex * d1x + ey * d1y) / den));
    }
  };

  if (closed) {
    const first = cuts[0] ?? 0;
    const stops = cuts.length ? [...cuts, first + n] : [first, first + n];
    nodes.push(node(X(first), Y(first), W(first)));
    for (let i = 0; i + 1 < stops.length; i++) {
      const a = stops[i]!,
        b = stops[i + 1]!;
      const free = !cuts.length;
      const lo = free ? -Infinity : a,
        hi = free ? Infinity : b;
      const mid = (a + b) >> 1;
      const ta = tangent(a, lo, hi),
        tb = tangent(b, lo, hi),
        tm = tangent(mid, lo, hi);
      // A loop with one corner or none has no direction to start from until it is halved.
      if (b - a > 3 && cuts.length < 2) {
        fit(a, mid, ta, tm, lo, hi, 0);
        fit(mid, b, tm, tb, lo, hi, 0);
      } else fit(a, b, ta, tb, lo, hi, 0);
    }
    const end = nodes.pop()!;
    nodes[0]!.inX = end.inX;
    nodes[0]!.inY = end.inY;
  } else {
    const stops = [0, ...cuts, n - 1];
    nodes.push(node(X(0), Y(0), W(0)));
    for (let i = 0; i + 1 < stops.length; i++) {
      const a = stops[i]!,
        b = stops[i + 1]!;
      fit(a, b, tangent(a, a, b), tangent(b, a, b), a, b, 0);
    }
  }
  const sharp = new Set(cuts.map((c) => `${s.x[c]},${s.y[c]}`));
  for (const p of nodes) if (sharp.has(`${p.x},${p.y}`)) p.corner = true;
  return { nodes, closed };
}

export function cubic(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, t: number): Vec {
  const v = 1 - t;
  const a = v * v * v,
    b = 3 * v * v * t,
    c = 3 * v * t * t,
    d = t * t * t;
  return { x: a * x0 + b * x1 + c * x2 + d * x3, y: a * y0 + b * y1 + c * y2 + d * y3 };
}

export const segmentCount = (p: Path): number => (p.nodes.length < 2 ? 0 : p.closed ? p.nodes.length : p.nodes.length - 1);

/** Turns a path into flat [x, y, w, ...] samples within about `tolerance` of the true curve. */
export function flattenPath(p: Path, tolerance = 0.25): number[] {
  const { nodes } = p;
  if (!nodes.length) return [];
  const out = [nodes[0]!.x, nodes[0]!.y, nodes[0]!.w];
  const segs = segmentCount(p);
  for (let i = 0; i < segs; i++) {
    const a = nodes[i]!,
      b = nodes[(i + 1) % nodes.length]!;
    const x1 = a.x + a.outX,
      y1 = a.y + a.outY,
      x2 = b.x + b.inX,
      y2 = b.y + b.inY;
    const bend = Math.max(Math.hypot(a.x - 2 * x1 + x2, a.y - 2 * y1 + y2), Math.hypot(x1 - 2 * x2 + b.x, y1 - 2 * y2 + b.y));
    const steps = Math.min(64, Math.max(1, Math.ceil(Math.sqrt((0.75 * bend) / tolerance))));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const q = cubic(a.x, a.y, x1, y1, x2, y2, b.x, b.y, t);
      out.push(q.x, q.y, a.w + (b.w - a.w) * t);
    }
  }
  if (p.closed && segs) out.length -= 3;
  return out;
}

/** Adds a node on segment `seg` at `t` without changing the curve. Returns the new path. */
export function insertNode(p: Path, seg: number, t: number): Path {
  const nodes = p.nodes.map((n) => ({ ...n }));
  const a = nodes[seg]!,
    b = nodes[(seg + 1) % nodes.length]!;
  const mix = (u: Vec, v: Vec): Vec => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
  const p1 = { x: a.x + a.outX, y: a.y + a.outY },
    p2 = { x: b.x + b.inX, y: b.y + b.inY };
  const q0 = mix(a, p1),
    q1 = mix(p1, p2),
    q2 = mix(p2, b);
  const r0 = mix(q0, q1),
    r1 = mix(q1, q2),
    m = mix(r0, r1);
  a.outX = q0.x - a.x;
  a.outY = q0.y - a.y;
  b.inX = q2.x - b.x;
  b.inY = q2.y - b.y;
  nodes.splice(seg + 1, 0, { x: m.x, y: m.y, w: a.w + (b.w - a.w) * t, inX: r0.x - m.x, inY: r0.y - m.y, outX: r1.x - m.x, outY: r1.y - m.y, corner: false });
  return { ...p, nodes };
}

/** Removes a node and stretches the neighbouring handles so the curve keeps its flow. */
export function removeNode(p: Path, index: number): Path {
  const nodes = p.nodes.map((n) => ({ ...n }));
  const n = nodes.length;
  if (p.closed || (index > 0 && index < n - 1)) {
    const prev = nodes[(index + n - 1) % n]!,
      next = nodes[(index + 1) % n]!,
      gone = nodes[index]!;
    const before = Math.hypot(gone.x - prev.x, gone.y - prev.y),
      after = Math.hypot(next.x - gone.x, next.y - gone.y);
    const total = before + after;
    if (before > 0 && after > 0) {
      prev.outX *= total / before;
      prev.outY *= total / before;
      next.inX *= total / after;
      next.inY *= total / after;
    }
  }
  nodes.splice(index, 1);
  return { nodes, closed: p.closed && nodes.length > 2 };
}

export function pathBounds(p: Path, pad = true): Rect | null {
  const f = flattenPath(p, 0.5);
  if (!f.length) return null;
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (let i = 0; i < f.length; i += 3) {
    const r = pad ? f[i + 2]! / 2 : 0;
    x0 = Math.min(x0, f[i]! - r);
    y0 = Math.min(y0, f[i + 1]! - r);
    x1 = Math.max(x1, f[i]! + r);
    y1 = Math.max(y1, f[i + 1]! + r);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
