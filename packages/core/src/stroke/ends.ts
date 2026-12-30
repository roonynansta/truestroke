import { clamp } from '../math';
import type { RawPath } from '../extract/trace';

/**
 * Tidy line ends.
 *
 * Hands stop a little short of the line they are heading for, or run a little past it. An end that comes close to
 * another line is led up to it; a short tail beyond a crossing is taken off; the two ends of an almost closed line
 * are brought together. How far an end may travel depends on the length of its line, so writing keeps its gaps.
 */
export interface EndOptions {
  /** Longest way an end may be led on, in pixels. */
  reach: number;
  /** Longest tail that may be taken off, in pixels. */
  tail: number;
}

/** Where an end rests: on line `on`. */
export interface Rest {
  on: number;
}

export interface Tidied<T extends RawPath> {
  lines: T[];
  /** For every line, what its start and its finish rest on. */
  rests: [Rest | null, Rest | null][];
  led: number;
  trimmed: number;
  closed: number;
}

interface Seg {
  line: number;
  i: number;
}

class Near {
  private readonly grid = new Map<number, Seg[]>();
  constructor(
    readonly lines: RawPath[],
    private readonly cell: number,
  ) {
    lines.forEach((l, line) => {
      const n = l.points.length / 3;
      for (let i = 0; i < (l.closed ? n : n - 1); i++) {
        const [ax, ay, bx, by] = this.seg({ line, i });
        for (let gy = Math.floor(Math.min(ay, by) / cell); gy <= Math.floor(Math.max(ay, by) / cell); gy++)
          for (let gx = Math.floor(Math.min(ax, bx) / cell); gx <= Math.floor(Math.max(ax, bx) / cell); gx++) {
            const k = gy * 65536 + gx,
              list = this.grid.get(k);
            if (list) list.push({ line, i });
            else this.grid.set(k, [{ line, i }]);
          }
      }
    });
  }
  seg({ line, i }: Seg): [number, number, number, number] {
    const p = this.lines[line]!.points,
      j = ((i + 1) * 3) % p.length;
    return [p[i * 3]!, p[i * 3 + 1]!, p[j]!, p[j + 1]!];
  }
  *around(x0: number, y0: number, x1: number, y1: number, r: number): Generator<Seg> {
    const c = this.cell;
    for (let gy = Math.floor((Math.min(y0, y1) - r) / c); gy <= Math.floor((Math.max(y0, y1) + r) / c); gy++)
      for (let gx = Math.floor((Math.min(x0, x1) - r) / c); gx <= Math.floor((Math.max(x0, x1) + r) / c); gx++) yield* this.grid.get(gy * 65536 + gx) ?? [];
  }
}

const crossing = (a: readonly number[], b: readonly number[]): { t: number; u: number } | null => {
  const rx = a[2]! - a[0]!,
    ry = a[3]! - a[1]!,
    sx = b[2]! - b[0]!,
    sy = b[3]! - b[1]!,
    d = rx * sy - ry * sx;
  if (Math.abs(d) < 1e-9) return null;
  const t = ((b[0]! - a[0]!) * sy - (b[1]! - a[1]!) * sx) / d,
    u = ((b[0]! - a[0]!) * ry - (b[1]! - a[1]!) * rx) / d;
  return u >= 0 && u <= 1 ? { t, u } : null;
};

export function closestOn(l: RawPath, x: number, y: number): { x: number; y: number; d: number; i: number } {
  const p = l.points,
    n = p.length / 3;
  let best = { x: p[0]!, y: p[1]!, d: Infinity, i: 0 };
  for (let i = 0; i < (l.closed ? n : Math.max(1, n - 1)); i++) {
    const a = i * 3,
      b = ((i + 1) % n) * 3,
      dx = p[b]! - p[a]!,
      dy = p[b + 1]! - p[a + 1]!,
      l2 = dx * dx + dy * dy,
      t = l2 ? clamp(((x - p[a]!) * dx + (y - p[a + 1]!) * dy) / l2, 0, 1) : 0,
      qx = p[a]! + dx * t,
      qy = p[a + 1]! + dy * t,
      d = Math.hypot(qx - x, qy - y);
    if (d < best.d) best = { x: qx, y: qy, d, i };
  }
  return best;
}

const flip = (p: number[]): number[] => {
  const out: number[] = [];
  for (let i = p.length - 3; i >= 0; i -= 3) out.push(p[i]!, p[i + 1]!, p[i + 2]!);
  return out;
};
const lengthOf = (p: number[]): number => {
  let l = 0;
  for (let i = 3; i < p.length; i += 3) l += Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
  return l;
};

/** Cuts `d` pixels off the finish. */
function shorten(p: number[], d: number): number[] {
  const out = p.slice();
  while (out.length > 6 && d > 0) {
    const n = out.length,
      l = Math.hypot(out[n - 3]! - out[n - 6]!, out[n - 2]! - out[n - 5]!);
    if (l > d) {
      const t = 1 - d / l;
      for (let k = 0; k < 3; k++) out[n - 3 + k] = out[n - 6 + k]! + (out[n - 3 + k]! - out[n - 6 + k]!) * t;
      return out;
    }
    out.length = n - 3;
    d -= l;
  }
  return out;
}

/** Direction of the finish, over about `span` pixels. */
function heading(p: number[], span: number): { x: number; y: number } {
  const n = p.length;
  let i = n - 3,
    l = 0;
  while (i > 0 && l < span) {
    l += Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
    i -= 3;
  }
  const dx = p[n - 3]! - p[i]!,
    dy = p[n - 2]! - p[i + 1]!,
    d = Math.hypot(dx, dy) || 1;
  return { x: dx / d, y: dy / d };
}

/** Length of a short hook at the very finish, where the ink of two lines runs together and a tracer turns aside. 0 for none. */
function hookAt(p: number[], w: number): number {
  let best = 0,
    most = 0.45;
  for (let k = w * 1.2; k < w * 3; k += w * 0.3) {
    const back = shorten(p, k),
      n = back.length,
      from = shorten(back, w * 0.6),
      dir = heading(from, w * 5),
      close = heading(from, w * 2),
      x = p[p.length - 3]! - back[n - 3]!,
      y = p[p.length - 2]! - back[n - 2]!,
      turn = Math.acos(clamp((x * dir.x + y * dir.y) / (Math.hypot(x, y) || 1), -1, 1));
    // Before a hook the line runs evenly. A corner further back is one that was drawn.
    if (turn > most && close.x * dir.x + close.y * dir.y > 0.94) {
      most = turn;
      best = k + w * 0.6;
    }
  }
  return best;
}

function leadTo(p: number[], x: number, y: number): number[] {
  const n = p.length,
    ax = p[n - 3]!,
    ay = p[n - 2]!,
    w = p[n - 1]!,
    steps = Math.max(1, Math.round(Math.hypot(x - ax, y - ay) / 1.5)),
    out = p.slice();
  for (let k = 1; k <= steps; k++) out.push(ax + ((x - ax) * k) / steps, ay + ((y - ay) * k) / steps, w);
  return out;
}

/**
 * Where several lines meet in one blot of ink, a tracer may lead a line round a corner while a third one starts right
 * there and carries it straight on. The two then change places.
 */
export function straightenThrough<T extends RawPath>(input: T[]): T[] {
  const lines = [...input];
  const reach = (l: RawPath): [number, number, number, number] => {
    const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < l.points.length; i += 3) {
      b[0] = Math.min(b[0], l.points[i]!);
      b[1] = Math.min(b[1], l.points[i + 1]!);
      b[2] = Math.max(b[2], l.points[i]!);
      b[3] = Math.max(b[3], l.points[i + 1]!);
    }
    return b;
  };
  const boxes = lines.map(reach);
  for (let q = 0; q < lines.length; q++)
    for (const e of [0, 1] as const) {
      const line = lines[q]!,
        size = lengthOf(line.points);
      if (line.closed || line.points.length < 12) continue;
      const own = e ? flip(line.points) : line.points,
        w = own[2]!;
      if (size < w * 5) continue;
      /** The way a part leaves the junction, a little off the blot itself. */
      const on = (p: number[], far: number) => {
        const from = shorten(flip(p), Math.min(lengthOf(p) * 0.3, w * 1.5)),
          h = heading(from, far);
        return { x: -h.x, y: -h.y };
      };
      const mine = on(shortPart(own, w * 8), w * 6);
      let swap: { p: number; at: number; keepStart: boolean; gain: number } | null = null;
      for (let p = 0; p < lines.length; p++) {
        const other = lines[p]!;
        if (p === q || other.closed) continue;
        const b0 = boxes[p]!,
          r = w * 1.6;
        if (own[0]! < b0[0] - r || own[1]! < b0[1] - r || own[0]! > b0[2] + r || own[1]! > b0[3] + r) continue;
        const c = closestOn(other, own[0]!, own[1]!);
        if (c.d > w * 1.6) continue;
        const cut = (c.i + 1) * 3,
          before = other.points.slice(0, cut),
          after = other.points.slice(cut);
        if (lengthOf(before) < w * 4 || lengthOf(after) < w * 4) continue;
        const a = on(shortPart(flip(before), w * 8), w * 6),
          b = on(shortPart(after, w * 8), w * 6);
        // Each is -1 when two parts leave the junction in opposite ways: one straight line.
        const ab = a.x * b.x + a.y * b.y,
          am = a.x * mine.x + a.y * mine.y,
          bm = b.x * mine.x + b.y * mine.y,
          best = Math.min(am, bm);
        const gain = Math.acos(clamp(-ab, -1, 1)) - Math.acos(clamp(-best, -1, 1));
        if (gain > 0.3 && best < -0.85 && (!swap || gain > swap.gain)) swap = { p, at: cut, keepStart: am < bm, gain };
      }
      if (!swap) continue;
      const other = lines[swap.p]!,
        before = other.points.slice(0, swap.at),
        after = other.points.slice(swap.at);
      if (swap.keepStart) {
        lines[swap.p] = { ...other, points: [...before, ...own] };
        lines[q] = { ...line, points: after };
      } else {
        lines[swap.p] = { ...other, points: [...flip(own), ...after] };
        lines[q] = { ...line, points: before };
      }
      boxes[swap.p] = reach(lines[swap.p]!);
      boxes[q] = reach(lines[q]!);
    }
  return lines;
}
/** The first `d` pixels of a line. */
function shortPart(p: number[], d: number): number[] {
  let l = 0,
    i = 3;
  for (; i < p.length && l < d; i += 3) l += Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
  return p.slice(0, Math.max(6, i));
}

/**
 * Two lines that stop at the same spot and carry on in each other's direction were one line, cut where a third one
 * crosses. `join` merges what belongs to them besides their points.
 */
export function joinThrough<T extends RawPath>(input: T[], join: (a: T, b: T) => T): T[] {
  const lines: (T | null)[] = [...input];
  const ends = input.flatMap((l, i) => (l.closed || l.points.length < 18 ? [] : ([0, 1] as const).map((e) => ({ i, e }))));
  const tip = ({ i, e }: { i: number; e: 0 | 1 }) => {
    const p = input[i]!.points,
      q = e ? p : flip(p),
      w = q[q.length - 1]!,
      n = q.length;
    return { x: q[n - 3]!, y: q[n - 2]!, w, dir: heading(shorten(q, Math.min(lengthOf(q) * 0.3, w * 1.2)), Math.max(16, w * 5)), long: lengthOf(q) };
  };
  const tips = ends.map(tip),
    near = new Near(input, 24);
  const cell = 32,
    grid = new Map<number, number[]>();
  tips.forEach((t, k) => {
    const g = Math.floor(t.y / cell) * 65536 + Math.floor(t.x / cell);
    grid.set(g, [...(grid.get(g) ?? []), k]);
  });
  const pairs: { a: number; b: number; cost: number }[] = [];
  tips.forEach((t, a) => {
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        for (const b of grid.get((Math.floor(t.y / cell) + dy) * 65536 + Math.floor(t.x / cell) + dx) ?? []) {
          const q = tips[b]!;
          if (b <= a || ends[a]!.i === ends[b]!.i) continue;
          const d = Math.hypot(t.x - q.x, t.y - q.y),
            w = Math.max(t.w, q.w),
            along = -(t.dir.x * q.dir.x + t.dir.y * q.dir.y);
          if (d > w * 3.2 || along < 0.88 || Math.min(t.w, q.w) < w * 0.55 || Math.min(t.long, q.long) < w * 5) continue;
          // Further apart than the pen is wide, a third line has to run through between them.
          const mx = (t.x + q.x) / 2,
            my = (t.y + q.y) / 2;
          if (
            d > w * 1.5 &&
            ![...near.around(mx, my, mx, my, w)].some((s) => s.line !== ends[a]!.i && s.line !== ends[b]!.i && closestOn(input[s.line]!, mx, my).d < w)
          )
            continue;
          pairs.push({ a, b, cost: 1 - along + d / (w * 20) });
        }
  });
  const used = new Set<number>();
  // Where each original line now lives, and which way round.
  const home = input.map((_, i) => ({ i, turned: false }));
  for (const p of pairs.sort((x, y) => x.cost - y.cost)) {
    if (used.has(p.a) || used.has(p.b)) continue;
    const A = ends[p.a]!,
      B = ends[p.b]!,
      ha = home[A.i]!,
      hb = home[B.i]!;
    if (ha.i === hb.i) continue;
    used.add(p.a);
    used.add(p.b);
    const la = lines[ha.i]!,
      lb = lines[hb.i]!,
      turnA = (A.e === 1) === ha.turned,
      turnB = (B.e === 0) === hb.turned,
      w = Math.max(tips[p.a]!.w, tips[p.b]!.w) * 0.8,
      first = shorten(turnA ? flip(la.points) : la.points, w),
      second = flip(shorten(turnB ? lb.points : flip(lb.points), w));
    lines[ha.i] = { ...join(la, lb), points: [...leadTo(first, second[0]!, second[1]!), ...second.slice(3)], closed: false };
    lines[hb.i] = null;
    const from = ha.i,
      gone = hb.i;
    for (const h of home) {
      if (h.i === from && turnA) h.turned = !h.turned;
      if (h.i === gone) {
        h.i = from;
        if (turnB) h.turned = !h.turned;
      }
    }
  }
  return lines.filter((l): l is T => !!l);
}

export function tidyEnds<T extends RawPath>(input: T[], o: EndOptions): Tidied<T> {
  const lines = input.map((l) => ({ ...l, points: l.points.slice() }));
  const size = lines.map((l) => lengthOf(l.points));
  const near = new Near(input, Math.max(12, o.reach));
  const rests: Tidied<T>['rests'] = lines.map(() => [null, null]);
  let led = 0,
    trimmed = 0,
    closed = 0;

  /** Whether something else is tied to a tail: a line that touches it but does not itself run through the crossing. */
  const tied = (at: number, on: number, points: number[], long: number, cx: number, cy: number, w: number): boolean => {
    let gone = 0,
      next = 0;
    for (let i = points.length - 3; i > 0 && gone < long; i -= 3) {
      const x = points[i]!,
        y = points[i + 1]!;
      if (gone >= next) {
        next += w;
        for (const s of near.around(x, y, x, y, w * 1.6)) {
          if (s.line === at || s.line === on) continue;
          const l = input[s.line]!;
          if (closestOn(l, x, y).d <= w * 1.6 && closestOn(l, cx, cy).d > w * 2.5) return true;
        }
      }
      gone += Math.hypot(points[i - 3]! - x, points[i - 2]! - y);
    }
    return false;
  };

  const finish = (at: number, points: number[], held = false): { points: number[]; rest: Rest | null } => {
    const n = points.length / 3,
      long = size[at]!,
      w = points[points.length - 1]!,
      x = points[points.length - 3]!,
      y = points[points.length - 2]!;
    // Another line close ahead of the end.
    const reach = Math.min(o.reach, long * 0.12 + w);
    const dir = heading(points, Math.max(10, w * 3));
    let best: { line: number; cost: number; d: number; cos: number } | null = null;
    const seen = new Set<number>();
    for (const s of near.around(x, y, x, y, reach)) {
      if (s.line === at || seen.has(s.line) || size[s.line]! < 4 * w) continue;
      seen.add(s.line);
      const q = closestOn(input[s.line]!, x, y);
      if (q.d > reach) continue;
      const cos = q.d < w ? 1 : ((q.x - x) * dir.x + (q.y - y) * dir.y) / q.d;
      if (cos < 0.3) continue;
      // A line that runs on past here holds an end better than one that stops here too.
      const l = input[s.line]!,
        m = l.points.length,
        stops = !l.closed && Math.min(Math.hypot(l.points[0]! - q.x, l.points[1]! - q.y), Math.hypot(l.points[m - 3]! - q.x, l.points[m - 2]! - q.y)) < w;
      // Two lines that stop side by side, such as whiskers, are not heading for each other.
      if (stops && cos < 0.75 && q.d > w * 1.5) continue;
      const cost = q.d / cos + (stops ? w * 2.5 : 0);
      if (!best || cost < best.cost) best = { line: s.line, cost, d: q.d, cos };
    }
    // A tail beyond a crossing, unless going on to the next line is the shorter way.
    const most = Math.min(o.tail, long * (held && long > o.tail ? 0.35 : 0.12), best ? best.cost * 2.2 : Infinity);
    let gone = 0;
    for (let i = n - 1; i > 0 && gone < most; i--) {
      const a = [points[i * 3]!, points[i * 3 + 1]!, points[i * 3 - 3]!, points[i * 3 - 2]!] as const,
        l = Math.hypot(a[2] - a[0], a[3] - a[1]);
      let hit: { t: number; line: number } | null = null;
      for (const s of near.around(a[0], a[1], a[2], a[3], 1)) {
        if (s.line === at || size[s.line]! < Math.max(gone * 3, 4 * w)) continue;
        const c = crossing(a, near.seg(s));
        if (c && c.t >= 0 && c.t <= 1 && (!hit || c.t < hit.t)) hit = { t: c.t, line: s.line };
      }
      if (hit && gone + hit.t * l <= most) {
        if (tied(at, hit.line, points, gone + hit.t * l, a[0] + (a[2] - a[0]) * hit.t, a[1] + (a[3] - a[1]) * hit.t, w)) break;
        const cut = gone + hit.t * l;
        if (cut > w * 0.75) trimmed++;
        return { points: shorten(points, cut), rest: { on: hit.line } };
      }
      gone += l;
    }
    if (!best) return { points, rest: null };
    // Skeletons bend where two pens' widths of ink meet, so a resting end is taken back a little and led on straight.
    const { line, d } = best;
    /** Where the line lands when its last `cut` pixels are taken off and it goes straight on for up to `far`. */
    const ahead = (cut: number, far: number) => {
      const back = shorten(points, cut),
        bx = back[back.length - 3]!,
        by = back[back.length - 2]!,
        to = heading(back, Math.max(12, w * 4)),
        ray = [bx, by, bx + to.x * far, by + to.y * far] as const;
      let aim: { x: number; y: number; t: number } | null = null;
      for (const s of near.around(ray[0], ray[1], ray[2], ray[3], 1)) {
        if (s.line !== line) continue;
        const c = crossing(ray, near.seg(s));
        if (c && c.t >= 0 && c.t <= 1 && (!aim || c.t < aim.t)) aim = { x: bx + to.x * far * c.t, y: by + to.y * far * c.t, t: c.t };
      }
      return { back, bx, by, aim };
    };
    const hook = d < w * 1.5 && long > w * 20 ? hookAt(points, w) : 0,
      past = hook ? ahead(hook, hook * 1.8 + w * 2) : null,
      // A real corner leads somewhere else than straight on would have.
      { back, bx, by, aim } =
        past?.aim && Math.hypot(past.aim.x - x, past.aim.y - y) < w * 3
          ? past
          : ahead(Math.min(long * 0.15, Math.max(0, w * 1.6 - d)), Math.max(d * 3.6, w * 2.6));
    // Going on straight never meets that line, and turning aside to it would draw a corner nobody drew.
    if (!aim && best.cos < 0.75 && best.d > w * 1.5) return { points, rest: null };
    if (best.d > w * 0.75) led++;
    const target = aim ?? closestOn(input[best.line]!, bx, by);
    return { points: leadTo(back, target.x, target.y), rest: { on: best.line } };
  };

  lines.forEach((l, i) => {
    if (l.closed || l.points.length < 12) return;
    const p = l.points,
      n = p.length,
      w = (p[2]! + p[n - 1]!) / 2,
      gap = Math.hypot(p[0]! - p[n - 3]!, p[1]! - p[n - 2]!);
    let a = finish(i, p);
    const b = finish(i, flip(a.points), !!a.rest);
    if (b.rest && !a.rest) {
      a = finish(i, flip(b.points), true);
      b.points = flip(a.points);
    }
    if (gap <= Math.min(o.reach, size[i]! * 0.12 + w) && size[i]! > gap * 5) {
      // Both ends of one line, close together: unless something else holds each of them, they belong to each other.
      if (!a.rest || !b.rest || a.rest.on === b.rest.on) {
        const u = heading(p, w * 3),
          v = heading(flip(p), w * 3);
        const meets =
          gap < w * 1.5 ||
          (p[0]! - p[n - 3]!) * u.x + (p[1]! - p[n - 2]!) * u.y > -0.3 * gap ||
          (p[n - 3]! - p[0]!) * v.x + (p[n - 2]! - p[1]!) * v.y > -0.3 * gap;
        if (meets) {
          l.closed = true;
          closed++;
          return;
        }
      }
    }
    l.points = flip(b.points);
    rests[i] = [b.rest, a.rest];
  });

  // Two loose ends of different lines that make a corner.
  const loose = lines.flatMap((l, i) => (l.closed ? [] : ([0, 1] as const).filter((e) => !rests[i]![e]).map((e) => ({ i, e, l }))));
  const used = new Set<string>();
  for (const p of loose)
    for (const q of loose) {
      if (q.i <= p.i || used.has(`${p.i}${p.e}`) || used.has(`${q.i}${q.e}`)) continue;
      const P = p.e ? p.l.points : flip(p.l.points),
        Q = q.e ? q.l.points : flip(q.l.points),
        ax = P[P.length - 3]!,
        ay = P[P.length - 2]!,
        bx = Q[Q.length - 3]!,
        by = Q[Q.length - 2]!,
        d = Math.hypot(ax - bx, ay - by),
        w = Math.max(P[P.length - 1]!, Q[Q.length - 1]!);
      if (d > Math.min(o.reach, Math.min(size[p.i]!, size[q.i]!) * 0.12 + w)) continue;
      const u = heading(P, w * 3),
        v = heading(Q, w * 3),
        c = u.x * v.y - u.y * v.x;
      let x = (ax + bx) / 2,
        y = (ay + by) / 2;
      if (d > w * 1.2) {
        // Further apart they have to head for the same point: two whiskers side by side do not.
        if (Math.abs(c) < 0.3) continue;
        const t = ((bx - ax) * v.y - (by - ay) * v.x) / c,
          q = ((bx - ax) * u.y - (by - ay) * u.x) / c;
        if (t < -w || q < -w || Math.max(t, q) > d * 1.5 + w) continue;
        x = ax + u.x * t;
        y = ay + u.y * t;
      }
      used.add(`${p.i}${p.e}`);
      used.add(`${q.i}${q.e}`);
      p.l.points = p.e ? leadTo(P, x, y) : flip(leadTo(P, x, y));
      q.l.points = q.e ? leadTo(Q, x, y) : flip(leadTo(Q, x, y));
      led++;
    }
  return { lines, rests, led, trimmed, closed };
}
