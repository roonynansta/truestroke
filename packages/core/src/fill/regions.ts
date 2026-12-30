import type { Point } from '../types';
import type { Path } from '../stroke/bezier';
import type { VectorObject } from '../vector/object';
import { createObject, flatOf } from '../vector/object';
import { distanceTransform } from '../extract/mask';
import { groupLoops, traceContours } from '../extract/contours';
import { traceLine } from '../stroke/refine';

/** The end of a line, pointing the way the pen was going when it stopped. */
export interface LineEnd extends Point {
  dx: number;
  dy: number;
  /** Half the line's width there. */
  r: number;
}

/** Every open end in a drawing, in the scale of the picture that the areas are looked for in. */
export function lineEnds(objects: VectorObject[], k: number): LineEnd[] {
  const out: LineEnd[] = [];
  for (const o of objects) {
    if (o.kind !== 'stroke' || !o.visible) continue;
    for (const p of o.paths) {
      if (p.closed || p.nodes.length < 2) continue;
      const f = flatOf(p),
        n = f.length / 3;
      for (const back of [false, true]) {
        const at = (i: number) => (back ? n - 1 - i : i) * 3,
          a = at(0),
          reach = Math.max(4, f[a + 2]! * 2);
        let j = 1;
        while (j < n - 1 && Math.hypot(f[at(j)]! - f[a]!, f[at(j) + 1]! - f[a + 1]!) < reach) j++;
        const dx = f[a]! - f[at(j)]!,
          dy = f[a + 1]! - f[at(j) + 1]!,
          l = Math.hypot(dx, dy) || 1;
        out.push({ x: f[a]! * k, y: f[a + 1]! * k, dx: dx / l, dy: dy / l, r: (f[a + 2]! * k) / 2 });
      }
    }
  }
  return out;
}

export interface Regions {
  width: number;
  height: number;
  /** Area number of every pixel. Areas meet in the middle of the lines, so colour never stops short of one. */
  label: Int32Array;
  /** Pixels in each area, lines left out. Index 0 is unused. */
  size: number[];
  /** Areas that reach the edge of the picture. */
  open: Set<number>;
}

/**
 * Cuts a line drawing into the areas a bucket would fill.
 *
 * Hand-drawn lines rarely close. Each loose end is therefore joined to the nearest line it points at or the nearest other
 * end, up to `gap` pixels away, with a wall that only the bucket sees. Drawings without line ends (painted or filled
 * shapes) are helped by a second rule: a neck narrower than `gap` counts as closed where it leads out of the drawing.
 */
export function findRegions(ink: Uint8Array, w: number, h: number, ends: LineEnd[], gap: number): Regions {
  const wall = new Uint8Array(w * h);
  for (let i = 0; i < wall.length; i++) wall[i] = ink[i]! > 96 ? 1 : 0;
  const bridges = joinEnds(wall, w, h, ends, gap);
  const free = new Uint8Array(w * h);
  for (let i = 0; i < free.length; i++) free[i] = wall[i] || bridges[i] ? 0 : 1;
  const label = new Int32Array(w * h),
    size = [0],
    open = new Set<number>();
  const flood = (seed: number, id: number, pass: (i: number) => boolean) => {
    const stack = [seed];
    label[seed] = id;
    let n = 0;
    while (stack.length) {
      const i = stack.pop()!,
        x = i % w,
        y = (i / w) | 0;
      n++;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) open.add(id);
      if (x > 0 && !label[i - 1] && pass(i - 1)) stack.push(((label[i - 1] = id), i - 1));
      if (x < w - 1 && !label[i + 1] && pass(i + 1)) stack.push(((label[i + 1] = id), i + 1));
      if (y > 0 && !label[i - w] && pass(i - w)) stack.push(((label[i - w] = id), i - w));
      if (y < h - 1 && !label[i + w] && pass(i + w)) stack.push(((label[i + w] = id), i + w));
    }
    return n;
  };
  for (let i = 0; i < free.length; i++) if (free[i] && !label[i]) size[size.length] = flood(i, size.length, (j) => free[j] === 1);

  undoSlivers(label, bridges, size, open, w, h, gap);
  if (gap > 1) closeNecks(label, size, open, w, h, gap);
  grow(label, w, h);
  return { width: w, height: h, label, size, open };
}

function joinEnds(wall: Uint8Array, w: number, h: number, ends: LineEnd[], gap: number): Uint8Array {
  const out = new Uint8Array(w * h);
  if (gap <= 0) return out;
  const draw = (ax: number, ay: number, bx: number, by: number) => {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
    for (let k = 0; k <= n; k++) {
      const x = Math.floor(ax + ((bx - ax) * k) / n),
        y = Math.floor(ay + ((by - ay) * k) / n);
      // Two pixels wide, so that a flood cannot slip through diagonally.
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) if (x + i >= 0 && y + j >= 0 && x + i < w && y + j < h) out[(y + j) * w + x + i] = 1;
    }
  };
  for (const e of ends) {
    if (e.x < 0 || e.y < 0 || e.x >= w || e.y >= h) continue;
    let best = Infinity,
      to: Point | null = null;
    // Another loose end is the likeliest partner, straight ahead or a little to the side.
    for (const q of ends) {
      if (q === e) continue;
      const dx = q.x - e.x,
        dy = q.y - e.y,
        d = Math.hypot(dx, dy);
      if (d > gap + e.r + q.r || d < 0.5) continue;
      const ahead = (dx * e.dx + dy * e.dy) / d,
        cost = d * (1.5 - ahead) * 0.7;
      if (cost < best) {
        best = cost;
        to = q;
      }
    }
    // Otherwise the first line met by looking forward in a fan.
    for (let a = -75; a <= 75; a += 7.5) {
      const s = Math.sin((a * Math.PI) / 180),
        c = Math.cos((a * Math.PI) / 180),
        vx = e.dx * c - e.dy * s,
        vy = e.dx * s + e.dy * c;
      for (let t = e.r + 2; t <= gap + e.r; t++) {
        const x = Math.floor(e.x + vx * t),
          y = Math.floor(e.y + vy * t);
        if (x < 0 || y < 0 || x >= w || y >= h) break;
        if (!wall[y * w + x]) continue;
        const cost = t * (1.35 - 0.35 * c);
        if (cost < best) {
          best = cost;
          to = { x: e.x + vx * (t + 1), y: e.y + vy * (t + 1) };
        }
        break;
      }
    }
    if (to) draw(e.x, e.y, to.x, to.y);
  }
  for (let i = 0; i < out.length; i++) if (wall[i]) out[i] = 0;
  return out;
}

/** A bridge that only cuts off a crumb closes no real gap: the crumb goes back to its neighbour. */
function undoSlivers(label: Int32Array, bridges: Uint8Array, size: number[], open: Set<number>, w: number, h: number, gap: number): void {
  const crumb = gap * gap * 1.5,
    into = size.map((_, i) => i),
    root = (i: number): number => (into[i] === i ? i : (into[i] = root(into[i]!)));
  const pairs = new Map<string, number>();
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!bridges[y * w + x]) continue;
      let a = 0;
      for (let j = -2; j <= 2; j++)
        for (let i = -2; i <= 2; i++) {
          const l = x + i >= 0 && y + j >= 0 && x + i < w && y + j < h ? label[(y + j) * w + x + i]! : 0;
          if (!l || l === a) continue;
          if (!a) a = l;
          else pairs.set(a < l ? `${a} ${l}` : `${l} ${a}`, 1);
        }
    }
  for (const key of pairs.keys()) {
    const [a, b] = key.split(' ').map(Number) as [number, number];
    const p = root(a),
      q = root(b);
    if (p === q || Math.min(size[p]!, size[q]!) > crumb) continue;
    const [small, large] = size[p]! < size[q]! ? [p, q] : [q, p];
    into[small] = large;
    size[large]! += size[small]!;
    size[small] = 0;
    if (open.delete(small)) open.add(large);
  }
  for (let i = 0; i < label.length; i++) if (label[i]) label[i] = root(label[i]!);
}

/** Splits rooms off the outside where only a neck narrower than `gap` leads in. */
function closeNecks(label: Int32Array, size: number[], open: Set<number>, w: number, h: number, gap: number): void {
  const outside = new Uint8Array(w * h);
  let any = false;
  for (let i = 0; i < label.length; i++) if (open.has(label[i]!)) any = (outside[i] = 1) === 1;
  if (!any) return;
  const d = distanceTransform(outside, w, h, false),
    core = new Int32Array(w * h),
    rooms: { id: number; from: number }[] = [];
  const stack: number[] = [];
  for (let s = 0; s < core.length; s++) {
    if (core[s] || d[s]! <= gap / 2) continue;
    const mark = -(rooms.length + 1),
      seen: number[] = [];
    let edge = false;
    core[s] = mark;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!,
        x = i % w,
        y = (i / w) | 0;
      seen.push(i);
      if (x < gap / 2 || y < gap / 2 || x >= w - gap / 2 || y >= h - gap / 2) edge = true;
      for (const j of [x > 0 ? i - 1 : i, x < w - 1 ? i + 1 : i, y > 0 ? i - w : i, y < h - 1 ? i + w : i])
        if (!core[j] && d[j]! > gap / 2) {
          core[j] = mark;
          stack.push(j);
        }
    }
    const from = label[s]!;
    if (!edge && seen.length > gap * gap * 2) {
      const id = size.length;
      size.push(seen.length);
      size[from]! -= seen.length;
      rooms.push({ id, from });
      for (const i of seen) core[i] = id;
    } else {
      rooms.push({ id: 0, from });
      for (const i of seen) core[i] = -1e9;
    }
  }
  if (!rooms.some((r) => r.id)) return;
  // Each room and the outside spread at the same pace over the necks between them.
  let front: number[] = [];
  for (let i = 0; i < core.length; i++) if (core[i]) front.push(i);
  while (front.length) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : i, x < w - 1 ? i + 1 : i, i >= w ? i - w : i, i < core.length - w ? i + w : i])
        if (outside[j] && !core[j]) {
          core[j] = core[i]!;
          next.push(j);
        }
    }
    front = next;
  }
  for (let i = 0; i < core.length; i++) if (core[i]! > 0) label[i] = core[i]!;
}

/** Every area grows into the lines around it until it meets the next one, near the middle of the line. */
function grow(label: Int32Array, w: number, h: number): void {
  let front: number[] = [];
  for (let i = 0; i < label.length; i++) if (label[i]) front.push(i);
  for (let round = 0; front.length; round++) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % w,
        y = (i / w) | 0,
        l = label[i]!;
      const take = (j: number) => {
        if (!label[j]) {
          label[j] = l;
          next.push(j);
        }
      };
      if (x > 0) take(i - 1);
      if (x < w - 1) take(i + 1);
      if (y > 0) take(i - w);
      if (y < h - 1) take(i + w);
      // Alternating with the diagonals makes the pace even in every direction.
      if (round % 2) {
        if (x > 0 && y > 0) take(i - w - 1);
        if (x < w - 1 && y > 0) take(i - w + 1);
        if (x > 0 && y < h - 1) take(i + w - 1);
        if (x < w - 1 && y < h - 1) take(i + w + 1);
      }
    }
    front = next;
  }
}

/** The area under a point, or 0 on a stray pixel. */
export const regionAt = (r: Regions, x: number, y: number): number =>
  x < 0 || y < 0 || x >= r.width || y >= r.height ? 0 : r.label[Math.floor(y) * r.width + Math.floor(x)]!;

/** One area as closed curves in document units; holes are further curves. */
export function regionPaths(r: Regions, id: number, k: number): Path[] {
  const { width: w, height: h, label } = r;
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (label[y * w + x] === id) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return [];
  const at = (x: number, y: number) => (label[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))] === id ? 1 : 0);
  return smoothPaths(at, w, h, { x0, y0, x1, y1 }, k);
}

/** The covered part of a see-through picture as closed curves. `cover` holds its alpha. */
export function maskPaths(cover: Uint8Array, w: number, h: number, k: number): Path[] {
  // Half-clear edge pixels belong to the picture; its own softness then draws the edge.
  const at = (x: number, y: number) => (cover[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]! > 60 ? 1 : 0);
  return smoothPaths(at, w, h, { x0: 0, y0: 0, x1: w - 1, y1: h - 1 }, k);
}

function smoothPaths(at: (x: number, y: number) => 0 | 1, w: number, h: number, box: { x0: number; y0: number; x1: number; y1: number }, k: number): Path[] {
  const { x0, y0, x1, y1 } = box;
  // A little blur turns pixel stairs into a smooth edge. Off the page counts as the same area, so page edges stay straight.
  const W = x1 - x0 + 5,
    H = y1 - y0 + 5,
    field = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const px = x + x0 - 2,
        py = y + y0 - 2;
      if (px < -1 || py < -1 || px > w || py > h) continue;
      let s = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += at(px + i, py + j) * (i && j ? 1 : i || j ? 2 : 4);
      field[y * W + x] = s * 15;
    }
  const groups = groupLoops(traceContours(field, W, H, 120), 6);
  return groups.flat().flatMap((loop) => {
    const points: number[] = [];
    for (let i = 0; i < loop.length; i += 2) points.push((loop[i]! + x0 - 2 + 0.5) * k, (loop[i + 1]! + y0 - 2 + 0.5) * k, 1);
    return points.length >= 9 ? [traceLine({ points, closed: true }, Math.max(0.5, k * 0.8))] : [];
  });
}

/** Enclosed area of a filled shape, holes taken off. */
export function shapeArea(o: VectorObject): number {
  let sum = 0;
  for (const p of o.paths) {
    const f = flatOf(p),
      n = f.length / 3;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      sum += f[i * 3]! * f[j * 3 + 1]! - f[j * 3]! * f[i * 3 + 1]!;
    }
  }
  return Math.abs(sum) / 2;
}
/** Pixels an area covers once it has grown into its lines. */
export function regionCover(r: Regions, id: number): number {
  let n = 0;
  for (const l of r.label) if (l === id) n++;
  return n;
}

export function regionObject(r: Regions, id: number, k: number, init: Partial<VectorObject>): VectorObject | null {
  const paths = regionPaths(r, id, k);
  return paths.length ? createObject({ kind: 'shape', origin: 'fill', ...init, paths }) : null;
}
