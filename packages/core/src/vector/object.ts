import type { Point, Rect } from '../types';
import { createId, round2 } from '../math';
import type { RawPath } from '../extract/trace';
import type { Path, PathNode } from '../stroke/bezier';
import { flattenPath, pathBounds } from '../stroke/bezier';
import type { FillStyle } from '../fill/style';
import type { TextStyle } from '../text/layout';
import type { AreaRole } from '../fill/look';
import type { Trim } from './trim';

/**
 * One piece of artwork.
 * - `stroke`: a centre line with a width at every node.
 * - `shape`: filled outlines; further paths cut holes (even-odd).
 */
export interface VectorObject {
  id: string;
  kind: 'stroke' | 'shape';
  paths: Path[];
  color: string;
  /** 0..1 */
  opacity: number;
  visible: boolean;
  locked: boolean;
  /** Lines exactly as traced from the scan, kept so every correction can be undone or redone. */
  raw?: RawPath[];
  /** Ids of the extracted lines this one came from. */
  sources?: string[];
  /** True once the artist changed the geometry by hand; global refinement then leaves it alone. */
  edited?: boolean;
  origin: 'scan' | 'pencil' | 'pen' | 'brush' | 'path' | 'shape' | 'fill' | 'text' | 'picture';
  /** Filled shapes: what they are made of. `color` is the first colour. */
  fill?: FillStyle;
  /** Filled shapes: an outline and a block behind them. */
  trim?: Trim;
  /** What a coloured area was taken for when a whole logo was coloured at once. */
  role?: AreaRole;
  /** Traced artwork: what this shape is a piece of. Shapes with the same `part` make one letter or one thing. */
  group?: Group;
  /** Letters: the words and how they are set. Gone once the shapes are changed by hand. */
  text?: TextStyle;
  /** A picture cut out along the shape. */
  picture?: PlacedPicture;
  /** Raster layers only: paints out instead of painting in. */
  erase?: boolean;
}

export interface Group {
  part: string;
  /** Letters in a row have the word and the line they stand in. */
  word?: string;
  line?: string;
}

/** A stored image; `place` turns its pixels into document positions. */
export interface PlacedPicture {
  asset: string;
  width: number;
  height: number;
  place: Matrix;
}

export function createObject(init: Pick<VectorObject, 'kind' | 'paths'> & Partial<VectorObject>): VectorObject {
  return { id: createId('s'), color: '#1c1b1a', opacity: 1, visible: true, locked: false, origin: 'pen', ...init };
}

const boundsCache = new WeakMap<VectorObject, Rect | null>();

/** Bounding box including line width. Cached per object, which is safe because objects are immutable. */
export function objectBounds(o: VectorObject): Rect | null {
  const hit = boundsCache.get(o);
  if (hit !== undefined) return hit;
  const b = unionBounds(o.paths.map((p) => pathBounds(p, o.kind === 'stroke')));
  boundsCache.set(o, b);
  return b;
}

export function unionBounds(list: (Rect | null)[]): Rect | null {
  let out: Rect | null = null;
  for (const r of list) {
    if (!r) continue;
    if (!out) {
      out = { ...r };
      continue;
    }
    const x = Math.min(out.x, r.x),
      y = Math.min(out.y, r.y);
    out = { x, y, width: Math.max(out.x + out.width, r.x + r.width) - x, height: Math.max(out.y + out.height, r.y + r.height) - y };
  }
  return out;
}

const flatCache = new WeakMap<Path, number[]>();
export function flatOf(p: Path): number[] {
  let f = flatCache.get(p);
  if (!f) {
    f = flattenPath(p);
    flatCache.set(p, f);
  }
  return f;
}

/** 2x3 affine matrix [a b c d e f] as in SVG and canvas. */
export type Matrix = [number, number, number, number, number, number];

export const translation = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export function scaling(sx: number, sy: number, c: Point): Matrix {
  return [sx, 0, 0, sy, c.x - c.x * sx, c.y - c.y * sy];
}
/** `b` first, then `a`. */
export const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];
export function rotation(angle: number, c: Point): Matrix {
  const s = Math.sin(angle),
    k = Math.cos(angle);
  return [k, s, -s, k, c.x - k * c.x + s * c.y, c.y - s * c.x - k * c.y];
}

export function transformObject(o: VectorObject, m: Matrix, scaleWidth = true): VectorObject {
  const k = scaleWidth ? Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) : 1;
  const map = (n: PathNode): PathNode => ({
    ...n,
    x: m[0] * n.x + m[2] * n.y + m[4],
    y: m[1] * n.x + m[3] * n.y + m[5],
    w: n.w * k,
    inX: m[0] * n.inX + m[2] * n.inY,
    inY: m[1] * n.inX + m[3] * n.inY,
    outX: m[0] * n.outX + m[2] * n.outY,
    outY: m[1] * n.outX + m[3] * n.outY,
  });
  const raw = o.raw?.map((r) => {
    const points = r.points.slice();
    for (let i = 0; i < points.length; i += 3) {
      const x = points[i]!,
        y = points[i + 1]!;
      points[i] = m[0] * x + m[2] * y + m[4];
      points[i + 1] = m[1] * x + m[3] * y + m[5];
      points[i + 2]! *= k;
    }
    return { ...r, points };
  });
  const out: VectorObject = { ...o, paths: o.paths.map((p) => ({ ...p, nodes: p.nodes.map(map) })), ...(raw ? { raw } : {}) };
  if (o.text) out.text = { ...o.text, place: multiply(m, o.text.place) };
  if (o.picture) out.picture = { ...o.picture, place: multiply(m, o.picture.place) };
  if (o.trim && k !== 1) {
    const { outline: a, block: b } = o.trim;
    out.trim = {
      ...(a ? { outline: { ...a, width: a.width * k } } : {}),
      ...(b ? { block: { ...b, x: b.x * k, y: b.y * k, ...(b.edge ? { edge: { ...b.edge, width: b.edge.width * k } } : {}) } } : {}),
    };
  }
  return out;
}

export function setObjectWidth(o: VectorObject, width: number): VectorObject {
  const now = averageWidth(o);
  const k = now > 0 ? width / now : 1;
  return { ...o, paths: o.paths.map((p) => ({ ...p, nodes: p.nodes.map((n) => ({ ...n, w: now > 0 ? n.w * k : width })) })) };
}

export function averageWidth(o: VectorObject): number {
  let s = 0,
    n = 0;
  for (const p of o.paths)
    for (const q of p.nodes) {
      s += q.w;
      n++;
    }
  return n ? s / n : 0;
}

/** Does the width change enough along the line to need an outline rather than a plain stroke? */
export function hasVariableWidth(p: Path): boolean {
  let lo = Infinity,
    hi = 0;
  for (const n of p.nodes) {
    lo = Math.min(lo, n.w);
    hi = Math.max(hi, n.w);
  }
  return hi - lo > Math.max(0.15, hi * 0.06);
}

/** An object whose shape is now changed by hand: letters stop being text. */
export function byHand(o: VectorObject): VectorObject {
  const { text: _text, ...rest } = o;
  return { ...rest, edited: true };
}

export const countNodes = (objects: VectorObject[]): number => objects.reduce((s, o) => s + o.paths.reduce((t, p) => t + p.nodes.length, 0), 0);

/** Shortest distance from a point to an object, 0 when inside a filled shape or on the line itself. */
export function distanceToObject(o: VectorObject, pt: Point): number {
  let best = Infinity;
  let crossings = 0;
  for (const p of o.paths) {
    const f = flatOf(p);
    const n = f.length / 3;
    if (n === 1) {
      best = Math.min(best, Math.hypot(pt.x - f[0]!, pt.y - f[1]!) - f[2]! / 2);
      continue;
    }
    const loop = p.closed || o.kind === 'shape';
    for (let i = 0; i < (loop ? n : n - 1); i++) {
      const a = i * 3,
        b = ((i + 1) % n) * 3;
      const ax = f[a]!,
        ay = f[a + 1]!,
        dx = f[b]! - ax,
        dy = f[b + 1]! - ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 ? Math.min(1, Math.max(0, ((pt.x - ax) * dx + (pt.y - ay) * dy) / l2)) : 0;
      const half = o.kind === 'stroke' ? (f[a + 2]! + (f[b + 2]! - f[a + 2]!) * t) / 2 : 0;
      best = Math.min(best, Math.hypot(pt.x - ax - dx * t, pt.y - ay - dy * t) - half);
      if (o.kind === 'shape' && ay > pt.y !== f[b + 1]! > pt.y && pt.x < ax + (dx * (pt.y - ay)) / dy) crossings++;
    }
  }
  return o.kind === 'shape' && crossings % 2 ? 0 : Math.max(0, best);
}

/** Topmost visible, unlocked object within `radius` of a point. */
export function hitTest(objects: VectorObject[], pt: Point, radius: number): VectorObject | null {
  let near: VectorObject | null = null,
    nearD = radius;
  for (let i = objects.length - 1; i >= 0; i--) {
    const o = objects[i]!;
    if (!o.visible || o.locked) continue;
    const b = objectBounds(o);
    if (!b || pt.x < b.x - radius || pt.y < b.y - radius || pt.x > b.x + b.width + radius || pt.y > b.y + b.height + radius) continue;
    // The room between letters counts as the text itself.
    if (o.text && pt.x >= b.x && pt.y >= b.y && pt.x <= b.x + b.width && pt.y <= b.y + b.height) return o;
    const d = distanceToObject(o, pt);
    if (d === 0) return o;
    if (d < nearD) {
      nearD = d;
      near = o;
    }
  }
  return near;
}

function segmentMeetsRect(x0: number, y0: number, x1: number, y1: number, r: Rect): boolean {
  let t0 = 0,
    t1 = 1;
  const clip = (d: number, q: number): boolean => {
    if (d === 0) return q >= 0;
    const t = q / d;
    if (d < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return clip(x0 - x1, x0 - r.x) && clip(x1 - x0, r.x + r.width - x0) && clip(y0 - y1, y0 - r.y) && clip(y1 - y0, r.y + r.height - y0);
}

/** Objects whose drawn line passes through the rectangle. */
export function inRect(objects: VectorObject[], r: Rect): VectorObject[] {
  return objects.filter((o) => {
    if (!o.visible || o.locked) return false;
    const b = objectBounds(o);
    if (!b || b.x > r.x + r.width || b.y > r.y + r.height || b.x + b.width < r.x || b.y + b.height < r.y) return false;
    if (b.x >= r.x && b.y >= r.y && b.x + b.width <= r.x + r.width && b.y + b.height <= r.y + r.height) return true;
    return o.paths.some((p) => {
      const f = flatOf(p);
      if (f.length === 3) return true;
      for (let i = 0; i + 3 < f.length; i += 3) if (segmentMeetsRect(f[i]!, f[i + 1]!, f[i + 3]!, f[i + 4]!, r)) return true;
      return false;
    });
  });
}

/** Objects with more than half of their length inside a freehand loop. */
export function inLasso(objects: VectorObject[], loop: Point[]): VectorObject[] {
  const inside = (x: number, y: number) => {
    let c = false;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[i]!,
        b = loop[j]!;
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  return objects.filter((o) => {
    if (!o.visible || o.locked) return false;
    let n = 0,
      hit = 0;
    for (const p of o.paths) {
      const f = flatOf(p);
      for (let i = 0; i < f.length; i += 3) {
        n++;
        if (inside(f[i]!, f[i + 1]!)) hit++;
      }
    }
    return n > 0 && hit > n / 2;
  });
}

/** Rounds coordinates to 1/100 px for storage. */
export function compactObject(o: VectorObject): VectorObject {
  const r = round2;
  return {
    ...o,
    paths: o.paths.map((p) => ({
      closed: p.closed,
      nodes: p.nodes.map((n) => ({ x: r(n.x), y: r(n.y), w: r(n.w), inX: r(n.inX), inY: r(n.inY), outX: r(n.outX), outY: r(n.outY), corner: n.corner })),
    })),
    ...(o.raw ? { raw: o.raw.map((p) => ({ closed: p.closed, points: p.points.map(r) })) } : {}),
  };
}
