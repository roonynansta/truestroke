import type { ProgressFn, Raster } from '../types';
import { clamp, createId, median } from '../math';
import type { Rgb } from '../image/ink';
import { toHex } from '../image/ink';
import { fitRaster } from '../image/ops';
import type { AreaRole } from '../fill/look';
import type { Path, PathNode } from '../stroke/bezier';
import { node } from '../stroke/bezier';
import { roundOf, roundPath } from '../stroke/circle';
import type { Samples } from '../stroke/polyline';
import { resample, smoothVar } from '../stroke/polyline';
import { pixelUnit, refineDefaultsFor, refineLine } from '../stroke/refine';
import type { VectorObject } from '../vector/object';
import { createObject } from '../vector/object';
import type { Artwork } from './artwork';
import { groupLoops, loopArea, traceContours } from './contours';
import { distanceTransform } from './mask';

/**
 * A simple version of a shaded logo: its outline, and one even colour inside.
 *
 * Shading has no edges to follow, so tracing every tone of it gives ragged patches. What is certain in such a picture
 * is where the logo stops and where its outline stops. Those two edges are measured to a fraction of a pixel, straight
 * sides are laid straight, and two sides meet in a point unless the corner was clearly drawn round.
 */
export function simpleArtwork(scan: Raster, skip: (color: Rgb) => boolean, progress: ProgressFn): Artwork {
  progress('Looking for the outline', 0.1);
  // Simple shapes do not get better with more pixels than this.
  const src = fitRaster(scan, 1000),
    { width: W, height: H } = src,
    grow = scan.width / W,
    ground = borderColor(src),
    away = new Float32Array(W * H);
  for (let i = 0; i < away.length; i++) away[i] = apart(src.data, i * 4, ground);
  const none: Artwork = { objects: [], ground: toHex(ground), colors: [], specks: 0 };
  const levels = Array.from(away)
    .filter((v) => v > 40)
    .sort((a, b) => a - b);
  if (levels.length < 30) return none;
  const coarse = Uint8Array.from(away, (v) => (v > Math.min(70, levels[levels.length >> 1]! * 0.5) ? 1 : 0));

  const objects: VectorObject[] = [],
    used = new Map<string, number>();
  let specks = 0;
  const parts = islands(coarse, W, H),
    largest = Math.max(...parts.map((p) => p.length));
  for (const part of parts) {
    if (part.length < Math.max(24, largest * 0.01)) {
      specks++;
      continue;
    }
    // Each piece is worked on in a window of its own.
    let left = W,
      top = H,
      right = 0,
      bottom = 0;
    for (const i of part) {
      left = Math.min(left, i % W);
      right = Math.max(right, i % W);
      top = Math.min(top, Math.floor(i / W));
      bottom = Math.max(bottom, Math.floor(i / W));
    }
    left = Math.max(0, left - 5);
    top = Math.max(0, top - 5);
    const w = Math.min(W, right + 6) - left,
      h = Math.min(H, bottom + 6) - top,
      n = w * h,
      size = Math.max(w, h),
      own = new Uint8Array(n),
      data = new Uint8ClampedArray(n * 4),
      far = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      const from = (y + top) * W + left;
      data.set(src.data.subarray(from * 4, (from + w) * 4), y * w * 4);
      far.set(away.subarray(from, from + w), y * w);
    }
    for (const i of part) own[(Math.floor(i / W) - top) * w + (i % W) - left] = 1;
    closeHoles(own, w, h, size * 0.022, (i) => far[i]! < 30);
    // The edge lies half way between the ground and whatever colour runs along it.
    const depth = distanceTransform(own, w, h),
      rim: number[] = [];
    for (let i = 0; i < n; i++) if (own[i] && depth[i]! >= 1.6 && depth[i]! < 3.4) rim.push(i);
    if (!rim.length) continue;
    const edge = middle(data, rim),
      reach = Math.max(40, apart(edge, 0, ground)),
      near = distanceTransform(
        Uint8Array.from(own, (v) => 1 - v),
        w,
        h,
      ),
      body = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (own[i] && depth[i]! > 2.2) body[i] = 255;
      else if (own[i] || near[i]! < 3) body[i] = Math.round(255 * clamp(far[i]! / reach, 0, 1));
    }
    progress('Separating outline and inside', 0.4);
    const inside = withinOutline(data, own, depth, rim, w, h, size);
    const add = (field: Uint8Array, least: number, color: Rgb, crisp: number, role: AreaRole) => {
      const groups = groupLoops(traceContours(field, w, h, 128), least);
      const hex = toHex(color);
      if (!groups.length || skip(color)) {
        if (groups.length) used.set(hex, -groups.length);
        return;
      }
      for (const g of groups) {
        const paths = g.map((loop) => cleanLoop(loop, W, H, crisp)).map((p) => placed(p, grow, left, top));
        objects.push(createObject({ id: createId('s'), kind: 'shape', paths, color: hex, origin: 'scan', role }));
        used.set(hex, (used.get(hex) ?? 0) + 1);
      }
    };
    progress('Laying the edges', 0.7);
    add(
      body,
      part.length * 0.3,
      inside
        ? inside.edge
        : plain(
            data,
            body.reduce<number[]>((l, v, i) => (v === 255 && l.push(i), l), []),
            ground,
          ),
      0.03,
      inside ? 'frame' : 'round',
    );
    const frame = inside?.even ? traceContours(body, w, h, 128).filter((l) => Math.abs(loopArea(l)) > part.length * 0.02) : [],
      inset = frame.length === 1 ? insetOf(frame[0]!, inside!.parts[0]!.field, w, h, W, H) : null;
    if (inset) {
      const color = inside!.parts[0]!.color,
        hex = toHex(color),
        left0 = skip(color);
      if (!left0)
        objects.push(createObject({ id: createId('s'), kind: 'shape', paths: [placed(inset, grow, left, top)], color: hex, origin: 'scan', role: 'round' }));
      used.set(hex, left0 ? -1 : (used.get(hex) ?? 0) + 1);
      continue;
    }
    for (const q of inside?.parts ?? []) add(q.field, q.size * 0.3, q.color, 0.06, 'round');
  }
  for (const o of objects) o.sources = [o.id];
  return {
    objects,
    ground: toHex(ground),
    colors: [...used].map(([color, v]) => ({ color, shapes: Math.abs(v), skipped: v < 0 })),
    specks,
  };
}

const apart = (d: ArrayLike<number>, i: number, c: ArrayLike<number>): number => Math.hypot(d[i]! - c[0]!, d[i + 1]! - c[1]!, d[i + 2]! - c[2]!);

/** The middle value of each channel. */
function middle(data: ArrayLike<number>, at: number[]): Rgb {
  const few = at.length > 20000 ? at.filter((_, i) => i % Math.ceil(at.length / 20000) === 0) : at;
  return [0, 1, 2].map((k) => Math.round(median(few.map((i) => data[i * 4 + k]!)))) as Rgb;
}

export function borderColor({ width: w, height: h, data }: Raster): Rgb {
  const m = Math.max(1, Math.round(Math.min(w, h) * 0.012)),
    at: number[] = [];
  for (let x = m; x < w - m; x++) at.push(m * w + x, (h - 1 - m) * w + x);
  for (let y = m; y < h - m; y++) at.push(y * w + m, y * w + w - 1 - m);
  const c = middle(data, at);
  return Math.min(...c) > 246 ? [255, 255, 255] : Math.max(...c) < 7 ? [0, 0, 0] : c;
}

/** The colour a shaded area reads as: its middle tone, without its highlights. */
function plain(data: ArrayLike<number>, at: number[], ground: Rgb): Rgb {
  const body = at.filter((i) => Math.min(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!) < 150 && apart(data, i * 4, ground) > 40);
  return middle(data, body.length > at.length * 0.35 ? body : at);
}

/** Connected areas of a mask, as lists of pixels. */
function islands(mask: Uint8Array, w: number, h: number, value = 1): number[][] {
  const seen = new Uint8Array(w * h),
    out: number[][] = [];
  for (let s = 0; s < mask.length; s++) {
    if (seen[s] || mask[s] !== value) continue;
    const list = [s];
    seen[s] = 1;
    for (let k = 0; k < list.length; k++) {
      const i = list[k]!,
        x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w])
        if (j >= 0 && j < mask.length && !seen[j] && mask[j] === value) {
          seen[j] = 1;
          list.push(j);
        }
    }
    out.push(list);
  }
  return out;
}

/** Fills holes, except those that are wide and as even as what lies around: the middle of a ring, the eye of an A. */
function closeHoles(mask: Uint8Array, w: number, h: number, wide: number, open: (i: number) => boolean): void {
  const back = distanceTransform(
    Uint8Array.from(mask, (v) => 1 - v),
    w,
    h,
  );
  for (const hole of islands(mask, w, h, 0)) {
    if (hole.some((i) => i % w === 0 || i % w === w - 1 || i < w || i >= w * (h - 1))) continue;
    const deep = hole.reduce((m, i) => Math.max(m, back[i]!), 0);
    if (deep > wide && hole.filter(open).length > hole.length * 0.6) continue;
    for (const i of hole) mask[i] = 1;
  }
}

interface Inside {
  edge: Rgb;
  /** The outline has the same thickness nearly everywhere. */
  even: boolean;
  parts: { field: Uint8Array; size: number; color: Rgb }[];
}

/**
 * What lies within the outline of one piece, or null when it has none.
 *
 * Both the outline and the inside may be shaded, so no single colour tells them apart. But walking from the rim inwards,
 * the largest jump in colour is where the outline ends. Every pixel goes to the side from which it is reached with the
 * least change of colour on the way.
 */
function withinOutline(data: ArrayLike<number>, own: Uint8Array, depth: ArrayLike<number>, rim: number[], w: number, h: number, size: number): Inside | null {
  const n = w * h,
    whole = own.reduce((m, v, i) => (v ? Math.max(m, depth[i]!) : m), 0),
    heart: number[] = [];
  for (let i = 0; i < n; i++) if (own[i] && depth[i]! > whole * 0.62) heart.push(i);
  if (whole < 5 || !heart.length) return null;
  const side = reached(data, own, [rim, heart], w, h),
    inner = Uint8Array.from(own, (v, i) => (v && side[i] === 2 ? 1 : 0)),
    thick: number[] = [];
  for (let i = w; i < n - w; i++) if (inner[i] && (!inner[i - 1] || !inner[i + 1] || !inner[i - w] || !inner[i + w])) thick.push(depth[i]!);
  // Where shading hides the end of the outline, it is as thick as everywhere else.
  const usual = thick.length ? median(thick) : 0;
  let deep = 0,
    both = 0;
  for (let i = 0; i < n; i++)
    if (own[i] && depth[i]! > usual + 0.7) {
      deep++;
      if (inner[i]) both++;
    }
  for (let i = 0; i < n; i++) if (own[i] && depth[i]! > usual * 1.7 + 1) inner[i] = 1;
  closeHoles(inner, w, h, size * 0.03, (i) => !own[i] || side[i] === 1);
  const found = islands(inner, w, h),
    top = Math.max(0, ...found.map((p) => p.length)),
    parts: Inside['parts'] = [],
    mask = new Uint8Array(n);
  for (const p of found) if (p.length >= Math.max(12, top * 0.03)) for (const i of p) mask[i] = 1;
  const within = distanceTransform(mask, w, h),
    beyond = distanceTransform(
      Uint8Array.from(mask, (v) => 1 - v),
      w,
      h,
    );
  // No clear change of colour along the way: the whole piece is one.
  const band: number[] = [],
    widths: number[] = [],
    jumps: number[] = [];
  for (let i = 0; i < n; i++) if (own[i] && !mask[i] && depth[i]! > 1.6) band.push(i);
  const mean = (x: number, y: number, inside: boolean): Rgb | null => {
    const c: Rgb = [0, 0, 0];
    let m = 0;
    for (let yy = Math.max(0, y - 3); yy <= Math.min(h - 1, y + 3); yy++)
      for (let xx = Math.max(0, x - 3); xx <= Math.min(w - 1, x + 3); xx++) {
        const j = yy * w + xx,
          d = inside ? within[j]! : beyond[j]!;
        if (d < 1.9 || d > 3.6 || (!inside && (!own[j] || depth[j]! < 1.6))) continue;
        for (let k = 0; k < 3; k++) c[k]! += data[j * 4 + k]!;
        m++;
      }
    return m ? (c.map((v) => v / m) as Rgb) : null;
  };
  const field = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (within[i]! > 1.9) field[i] = 255;
    else if (within[i]! > 0 || beyond[i]! < 2) {
      const x = i % w,
        y = Math.floor(i / w),
        a = mean(x, y, false),
        b = mean(x, y, true);
      let v = mask[i] ? 0.75 : 0.25;
      if (a && b) {
        const gap = apart(a, 0, b);
        if (mask[i] && within[i]! < 1.5) {
          jumps.push(gap);
          widths.push(depth[i]!);
        }
        if (gap > 30) v = [0, 1, 2].reduce((t, k) => t + ((data[i * 4 + k]! - a[k]!) * (b[k]! - a[k]!)) / (gap * gap), 0);
      }
      // The edge may shift by a part of a pixel, but never change sides.
      field[i] = Math.round(255 * clamp(v, mask[i] ? 0.5 : 0, mask[i] ? 1 : 0.49));
    }
  }
  if (!jumps.length || median(jumps) < 45 || median(widths) > whole * 0.6) return null;
  for (const p of found) {
    if (!mask[p[0]!] || p.reduce((m, i) => Math.max(m, within[i]!), 0) < Math.max(1.8, size * 0.008)) continue;
    const self = new Uint8Array(n);
    for (const i of p) self[i] = 1;
    const own2 = new Uint8Array(n);
    for (let i = 0; i < n; i++)
      if (self[i]) own2[i] = field[i]!;
      else if (!mask[i] && field[i] && around(self, i, w, h)) own2[i] = field[i]!;
    parts.push({ field: own2, size: p.length, color: plain(data, p, [0, 0, 0]) });
  }
  return parts.length ? { edge: shade(data, band, depth), even: parts.length === 1 && both > deep * 0.88, parts } : null;
}

const around = (m: Uint8Array, i: number, w: number, h: number): boolean => {
  const x = i % w,
    y = Math.floor(i / w);
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) if (x + dx >= 0 && y + dy >= 0 && x + dx < w && y + dy < h && m[(y + dy) * w + x + dx]) return true;
  return false;
};

/** The tone an outline reads as: the one it holds most of, away from its soft edges. */
function shade(data: ArrayLike<number>, band: number[], depth: ArrayLike<number>): Rgb {
  const core = band.filter((i) => depth[i]! > 2.2),
    at = core.length > 20 ? core : band,
    bins = new Map<number, number[]>();
  for (const i of at) {
    const key = ((data[i * 4]! >> 6) << 4) | ((data[i * 4 + 1]! >> 6) << 2) | (data[i * 4 + 2]! >> 6);
    const b = bins.get(key);
    if (b) b.push(i);
    else bins.set(key, [i]);
  }
  return middle(data, [...bins.values()].sort((a, b) => b.length - a.length)[0] ?? at);
}

/** For every pixel of a mask, from which of the seed areas it is reached with the least change of colour: 1, 2, ... */
function reached(data: ArrayLike<number>, mask: Uint8Array, seeds: number[][], w: number, h: number): Uint8Array {
  const n = w * h,
    cost = new Float32Array(n).fill(Infinity),
    from = new Uint8Array(n),
    // Costs are rounded to whole steps, so a ring of lists does for a queue.
    RING = 2048,
    queue: number[][] = Array.from({ length: RING }, () => []);
  let left = 0;
  seeds.forEach((list, k) => {
    for (const i of list) {
      cost[i] = 0;
      from[i] = k + 1;
      queue[0]!.push(i);
      left++;
    }
  });
  for (let at = 0; left > 0; at++) {
    const now = queue[at % RING]!;
    for (let q = 0; q < now.length; q++) {
      const i = now[q]!;
      left--;
      if (cost[i] !== at) continue;
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= n || !mask[j]) continue;
        const c = at + 1 + Math.round(apart(data, i * 4, [data[j * 4]!, data[j * 4 + 1]!, data[j * 4 + 2]!]));
        if (c >= cost[j]!) continue;
        cost[j] = c;
        from[j] = from[i]!;
        queue[c % RING]!.push(j);
        left++;
      }
    }
    queue[at % RING] = [];
  }
  return from;
}

/** Hue in degrees, and how much colour there is at all, 0..1. */
export function hueOf([r, g, b]: Rgb): { hue: number; chroma: number } {
  const top = Math.max(r, g, b),
    d = top - Math.min(r, g, b);
  if (!d) return { hue: 0, chroma: 0 };
  const h = top === r ? ((g - b) / d + 6) % 6 : top === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { hue: h * 60, chroma: d / 255 };
}

const placed = (p: Path, k: number, x: number, y: number): Path => ({
  closed: p.closed,
  nodes: p.nodes.map((q) => ({ ...q, x: (q.x + x) * k, y: (q.y + y) * k, inX: q.inX * k, inY: q.inY * k, outX: q.outX * k, outY: q.outY * k })),
});

interface Side {
  /** First and last sample of the sound part. */
  a: number;
  b: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  len: number;
}

/** One edge of a simple shape: straight sides, points where they meet, round corners and smooth curves. */
export function cleanLoop(loop: number[], w: number, h: number, crisp = 0.03): Path {
  const unit = pixelUnit(w, h),
    { s, calm, size, slack } = calmed(loop),
    n = s.n;
  const round = roundOf(calm, unit);
  if (round) return roundPath(round, s.w);
  const sides = straightSides(calm, slack);
  if (sides.length < 2) return soft(calm, 0, n, true, w, h);
  const at = (k: number) => ((k % n) + n) % n,
    nodes: PathNode[] = [],
    way = Math.sign(loopArea(loop));
  sides.forEach((p, i) => {
    const q = sides[(i + 1) % sides.length]!,
      from = p.b,
      to = q.a + (q.a <= p.b ? n : 0),
      turn = Math.atan2(p.dx * q.dy - p.dy * q.dx, p.dx * q.dx + p.dy * q.dy),
      c = cornerOf(calm, p, q, slack);
    if (c) {
      const { x, y } = c;
      let d = Infinity;
      for (let k = from; k <= to; k++) d = Math.min(d, Math.hypot(calm.x[at(k)]! - x, calm.y[at(k)]! - y));
      const half = (Math.PI - Math.abs(turn)) / 2,
        r = d / Math.max(0.02, 1 / Math.sin(half) - 1),
        leg = r / Math.tan(half);
      // Blur and small pictures round every point a little. Only what goes beyond that was drawn round.
      const notch = turn * way > 0;
      if (r < Math.max(3.4, size * (notch ? 0.07 : crisp)) || leg > Math.min(c.ahead, c.behind) + slack * 4) nodes.push(node(x, y, 1, true));
      else {
        // A sharp turn takes two pieces to stay a true arc.
        const parts = Math.abs(turn) > 1.7 ? 2 : 1,
          k = (4 / 3) * Math.tan(Math.abs(turn) / parts / 4) * r,
          hand = Math.sign(turn),
          mx = x - p.dx * leg - p.dy * hand * r,
          my = y - p.dy * leg + p.dx * hand * r;
        for (let j = 0; j <= parts; j++) {
          const t = (turn * j) / parts,
            dx = p.dx * Math.cos(t) - p.dy * Math.sin(t),
            dy = p.dx * Math.sin(t) + p.dy * Math.cos(t),
            e = node(mx + dy * hand * r, my - dx * hand * r, 1);
          if (j < parts) [e.outX, e.outY] = [dx * k, dy * k];
          if (j) [e.inX, e.inY] = [-dx * k, -dy * k];
          nodes.push(e);
        }
      }
      return;
    }
    // Anything else between two sides is a curve of its own.
    const curve = soft(calm, from, to, false, w, h).nodes;
    if (Math.abs(turn) < 0.12 && curve.length <= 2) {
      nodes.push(node((calm.x[at(from)]! + calm.x[at(to)]!) / 2, (calm.y[at(from)]! + calm.y[at(to)]!) / 2, 1));
      return;
    }
    nodes.push(...curve);
  });
  return { closed: true, nodes };
}

function calmed(loop: number[]): { s: Samples; calm: Samples; size: number; slack: number } {
  const flat: number[] = [];
  for (let i = 0; i < loop.length; i += 2) flat.push(loop[i]! + 0.5, loop[i + 1]! + 0.5, 1);
  const s = resample(flat, true, 0.75),
    n = s.n,
    calm: Samples = { ...s, x: smoothVar(s.x, 1.4 / s.step, true), y: smoothVar(s.y, 1.4 / s.step, true) };
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, s.x[i]!);
    x1 = Math.max(x1, s.x[i]!);
    y0 = Math.min(y0, s.y[i]!);
    y1 = Math.max(y1, s.y[i]!);
  }
  const size = Math.hypot(x1 - x0, y1 - y0);
  return { s, calm, size, slack: Math.max(0.8, size * 0.0075) };
}

/** Where two straight sides meet, if nothing but a corner lies between them. */
function cornerOf(
  s: Samples,
  p: Side,
  q: Side,
  slack: number,
): { x: number; y: number; turn: number; ahead: number; behind: number; from: number; to: number } | null {
  const { n } = s,
    at = (k: number) => ((k % n) + n) % n,
    from = p.b,
    to = q.a + (q.a <= p.b ? n : 0),
    cross = p.dx * q.dy - p.dy * q.dx,
    turn = Math.atan2(cross, p.dx * q.dx + p.dy * q.dy);
  if (Math.abs(turn) < 0.12) return null;
  const t = ((q.x - p.x) * q.dy - (q.y - p.y) * q.dx) / cross,
    x = p.x + p.dx * t,
    y = p.y + p.dy * t,
    // A corner belongs to the two sides alone: what lies between them is no longer than going round it takes.
    gap = (to - from) * s.step,
    ahead = (x - s.x[at(from)]!) * p.dx + (y - s.y[at(from)]!) * p.dy,
    behind = (s.x[at(to)]! - x) * q.dx + (s.y[at(to)]! - y) * q.dy;
  const sound =
    ahead > -slack * 3 &&
    behind > -slack * 3 &&
    gap < Math.max(ahead + behind, 0) * 1.25 + slack * 3 &&
    ahead < p.len * 2 + slack * 4 &&
    behind < q.len * 2 + slack * 4;
  return sound ? { x, y, turn, ahead, behind, from, to } : null;
}

/**
 * The inside of an outline that is equally thick all along and has straight sides: the same sides, each moved in as far
 * as the outline is thick there. Shading blurs the inner edge in places, but not all along a side.
 */
function insetOf(loop: number[], field: Uint8Array, w: number, h: number, W: number, H: number): Path | null {
  const { calm, slack } = calmed(loop),
    sides = straightSides(calm, slack),
    way = Math.sign(loopArea(loop)),
    at = (k: number) => ((k % calm.n) + calm.n) % calm.n;
  if (sides.length < 3 || roundOf(calm, pixelUnit(W, H)) || sides.some((p, i) => !cornerOf(calm, p, sides[(i + 1) % sides.length]!, slack))) return null;
  const moved: Side[] = [];
  for (const p of sides) {
    const nx = p.dy * way,
      ny = -p.dx * way,
      seen: number[] = [];
    for (let k = p.a; k <= p.b + (p.b < p.a ? calm.n : 0); k++) {
      const t = (calm.x[at(k)]! - p.x) * p.dx + (calm.y[at(k)]! - p.y) * p.dy;
      let last = 0;
      for (let d = 0; d < Math.max(w, h) * 0.3; d += 0.5) {
        const x = p.x + p.dx * t + nx * d - 0.5,
          y = p.y + p.dy * t + ny * d - 0.5,
          x0 = Math.floor(x),
          y0 = Math.floor(y);
        if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) break;
        const u = x - x0,
          v = y - y0,
          i = y0 * w + x0,
          f = (field[i]! * (1 - u) + field[i + 1]! * u) * (1 - v) + (field[i + w]! * (1 - u) + field[i + w + 1]! * u) * v;
        if (f >= 128) {
          seen.push(d - 0.5 * ((f - 128) / Math.max(1, f - last)));
          break;
        }
        last = f;
      }
    }
    if (seen.length < 4) return null;
    const d = median(seen);
    moved.push({ ...p, x: p.x + nx * d, y: p.y + ny * d });
  }
  const nodes = moved.map((p, i) => {
    const q = moved[(i + 1) % moved.length]!,
      t = ((q.x - p.x) * q.dy - (q.y - p.y) * q.dx) / (p.dx * q.dy - p.dy * q.dx);
    return node(p.x + p.dx * t, p.y + p.dy * t, 1, true);
  });
  // A side too short for the thickness of the outline would turn round.
  const turned = nodes.some((b, i) => {
    const a = nodes[(i + nodes.length - 1) % nodes.length]!;
    return (b.x - a.x) * moved[i]!.dx + (b.y - a.y) * moved[i]!.dy <= 0;
  });
  return turned ? null : { closed: true, nodes };
}

/** A stretch of the edge as one smooth line. */
function soft(s: Samples, from: number, to: number, closed: boolean, w: number, h: number): Path {
  const points: number[] = [];
  for (let k = from; k < to + (closed ? 0 : 1); k++) points.push(s.x[((k % s.n) + s.n) % s.n]!, s.y[((k % s.n) + s.n) % s.n]!, 1);
  return refineLine({ points, closed }, { ...refineDefaultsFor(w, h), simplify: 60 }, pixelUnit(w, h)).path;
}

/** The parts of a closed edge that are straight, in order. */
function straightSides(s: Samples, slack: number): Side[] {
  const { n } = s,
    at = (k: number) => ((k % n) + n) % n;
  // Two points far apart are certain to be on the outline of the polygon.
  let first = 0,
    best = -1;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(s.x[i]! - s.x[0]!, s.y[i]! - s.y[0]!);
    if (d > best) {
      best = d;
      first = i;
    }
  }
  let second = first;
  best = -1;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(s.x[i]! - s.x[first]!, s.y[i]! - s.y[first]!);
    if (d > best) {
      best = d;
      second = i;
    }
  }
  const marks = new Set([first, second]),
    off = (i: number, a: number, b: number) => {
      const dx = s.x[at(b)]! - s.x[at(a)]!,
        dy = s.y[at(b)]! - s.y[at(a)]!,
        l = Math.hypot(dx, dy) || 1;
      return Math.abs((s.x[at(i)]! - s.x[at(a)]!) * dy - (s.y[at(i)]! - s.y[at(a)]!) * dx) / l;
    },
    work: [number, number][] = [
      [first, second < first ? second + n : second],
      [second, first < second ? first + n : first],
    ];
  while (work.length) {
    const [a, b] = work.pop()!;
    let top = slack,
      k = -1;
    for (let i = a + 1; i < b; i++) {
      const d = off(i, a, b);
      if (d > top) {
        top = d;
        k = i;
      }
    }
    if (k < 0) continue;
    marks.add(at(k));
    work.push([a, k], [k, b]);
  }
  const line = (a: number, b: number): (Side & { off: number }) | null => {
    const m = b - a + 1;
    if (m < 4) return null;
    let mx = 0,
      my = 0;
    for (let k = a; k <= b; k++) {
      mx += s.x[at(k)]! / m;
      my += s.y[at(k)]! / m;
    }
    let xx = 0,
      xy = 0,
      yy = 0;
    for (let k = a; k <= b; k++) {
      const u = s.x[at(k)]! - mx,
        v = s.y[at(k)]! - my;
      xx += u * u;
      xy += u * v;
      yy += v * v;
    }
    const t = 0.5 * Math.atan2(2 * xy, xx - yy);
    let dx = Math.cos(t),
      dy = Math.sin(t);
    const ex = s.x[at(b)]! - s.x[at(a)]!,
      ey = s.y[at(b)]! - s.y[at(a)]!;
    if (dx * ex + dy * ey < 0) [dx, dy] = [-dx, -dy];
    let worst = 0;
    for (let k = a; k <= b; k++) worst = Math.max(worst, Math.abs((s.x[at(k)]! - mx) * dy - (s.y[at(k)]! - my) * dx));
    return { a, b, x: mx, y: my, dx, dy, len: Math.hypot(ex, ey), off: worst };
  };
  const stops = [...marks].sort((a, b) => a - b),
    found: Side[] = [];
  stops.forEach((a, i) => {
    const b = i + 1 < stops.length ? stops[i + 1]! : stops[0]! + n,
      cut = Math.min(Math.round((b - a) * 0.16), Math.round((slack * 4) / s.step)),
      side = line(a + cut, b - cut);
    if (!side || side.len < slack * 7 || side.off > slack * 0.55) return;
    // A short piece of a curve looks straight too, but its two halves point different ways.
    const mid = (side.a + side.b) >> 1,
      p = line(side.a, mid),
      q = line(mid, side.b);
    if (p && q && p.dx * q.dx + p.dy * q.dy < (side.len < slack * 18 ? 0.9985 : 0.9965)) return;
    found.push(side);
  });
  // One side that was cut in two by a small bump is still one side.
  for (let i = 0; found.length > 2 && i < found.length; i++) {
    const p = found[i]!,
      q = found[(i + 1) % found.length]!,
      b = q.b + (q.b <= p.a ? n : 0),
      gap = (q.a + (q.a <= p.a ? n : 0) - p.b) * s.step;
    if (p.dx * q.dx + p.dy * q.dy < 0.985 || gap > (p.len + q.len) * 0.5) continue;
    const both = line(p.a, b);
    if (!both || both.off > slack * 1.1) continue;
    found[i] = both;
    found.splice((i + 1) % found.length, 1);
    i = Math.max(-1, i - 2);
  }
  return found.map((q) => ({ ...q, a: at(q.a), b: at(q.b) })).sort((p, q) => p.a - q.a);
}
