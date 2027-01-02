import type { Rgb } from '../image/ink';
import { components, distanceTransform } from './mask';

/** Something in a picture that belongs together: a letter with all its shades, a coin, a star. */
export interface Part {
  /** Colour, as a place in the palette, that most of it has. */
  main: number;
  /** Average of all its colours. */
  tone: Rgb;
  /** How many colours it has. */
  colors: number;
  area: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** It lies on the edge that runs around everything, and not on the ground. */
  held: boolean;
  /** Letters next to each other form a word, words next to each other a line. 0 when it stands alone. */
  word: number;
  line: number;
}
export interface Parts {
  /** Colour of the one edge that runs around the parts, or -1. */
  frame: number;
  /** For every pixel the part it belongs to, counted from 1; 0 is ground or the edge around the parts. */
  of: Int32Array;
  /** `list[0]` is unused. */
  list: Part[];
}

/**
 * Finds what belongs together in flat artwork. `label` holds the colour of every pixel. Titles have one dark edge around
 * all their letters, which would tie everything to one piece, so that edge is recognised first and left out.
 */
export function findParts(label: Uint8Array, w: number, h: number, palette: Rgb[], ground: number, least: number): Parts {
  const n = w * h,
    frame = edgeColor(label, w, h, palette.length, ground),
    art = Uint8Array.from(label, (v) => (v === ground || v === frame ? 0 : 1)),
    c = components(art, w, h, 1, undefined, false),
    of = Int32Array.from(c.labels),
    list: Part[] = [];
  const blank = (): Part => ({ main: 0, tone: [0, 0, 0], colors: 0, area: 0, left: w, top: h, right: -1, bottom: -1, held: false, word: 0, line: 0 });
  for (let i = 0; i <= c.count; i++) list.push(blank());
  const grow = (p: Part, i: number) => {
    const x = i % w,
      y = (i - x) / w;
    p.area++;
    if (x < p.left) p.left = x;
    if (x > p.right) p.right = x;
    if (y < p.top) p.top = y;
    if (y > p.bottom) p.bottom = y;
  };
  const used = list.map(() => new Uint32Array(palette.length)),
    inner = list.map(() => new Uint32Array(palette.length)),
    toFrame = new Uint32Array(c.count + 1),
    toGround = new Uint32Array(c.count + 1);
  for (let i = 0; i < n; i++) {
    const p = of[i]!;
    if (!p) continue;
    grow(list[p]!, i);
    used[p]![label[i]!]!++;
    const x = i % w;
    // The slope between two colours can look like a third, so only the middle of an area says which colours there are.
    if (x && x < w - 1 && i >= w && i < n - w && [i - 1, i + 1, i - w, i + w].every((j) => label[j] === label[i])) inner[p]![label[i]!]!++;
    for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= n || of[j]) continue;
      if (label[j] === frame) toFrame[p]!++;
      else toGround[p]!++;
    }
  }
  list.forEach((p, i) => {
    used[i]!.forEach((v, k) => {
      if (v > used[i]![p.main]!) p.main = k;
    });
    p.colors = inner[i]!.reduce((s, v) => s + (v > least / 2 ? 1 : 0), 0);
    p.held = toFrame[i]! > toGround[i]!;
    p.tone = [0, 1, 2].map((c) => used[i]!.reduce((s, v, k) => s + v * palette[k]![c]!, 0) / Math.max(1, p.area)) as Rgb;
  });

  // The edge colour shut in by one part, as in the eye of an A or the marks on a clock, goes with that part.
  if (frame >= 0) {
    const e = components(
        Uint8Array.from(label, (v) => (v === frame ? 1 : 0)),
        w,
        h,
        1,
        undefined,
        false,
      ),
      // 0 not seen yet, -1 open or between several parts.
      within = new Int32Array(e.count + 1);
    for (let i = 0; i < n; i++) {
      const q = e.labels[i]!;
      if (!q || within[q] === -1) continue;
      const x = i % w;
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i + w < n ? i + w : -1]) {
        if (j >= 0 && e.labels[j]) continue;
        const p = j < 0 ? 0 : of[j]!;
        if (!p || (within[q] && within[q] !== p)) within[q] = -1;
        else within[q] = p;
      }
    }
    for (let i = 0; i < n; i++) {
      const q = e.labels[i]!;
      if (q && within[q]! > 0) of[i] = within[q]!;
    }
  }
  const home = joinDots(list);
  if (home.size) for (let i = 0; i < n; i++) of[i] = home.get(of[i]!) ?? of[i]!;
  findWords(list, of, w, least);
  return { frame, of, list };
}

/** The colour that most of the art's outside has, when it also lies between and around other things. */
export function edgeColor(label: Uint8Array, w: number, h: number, colors: number, ground: number, holds = true): number {
  const outside = new Uint32Array(colors),
    inside = new Uint32Array(colors),
    size = new Uint32Array(colors);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x,
        v = label[i]!;
      if (v === ground) continue;
      size[v]!++;
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        const o = label[j]!;
        if (o === ground) outside[v]!++;
        else if (o !== v) inside[v]!++;
      }
    }
  const all = outside.reduce((s, v) => s + v, 0),
    k = outside.indexOf(Math.max(...outside));
  // It has others on its inner side, and is a band and not an area with a few things on it.
  if (holds && inside[k]! <= outside[k]! * 0.5) return -1;
  return colors > 2 && k >= 0 && outside[k]! > all * 0.5 && outside[k]! + inside[k]! > size[k]! * 0.04 ? k : -1;
}

const like = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 70;

/** The dot of an i or of a question mark belongs to what stands under or over it. Returns which goes with which. */
function joinDots(list: Part[]): Map<number, number> {
  const merged = new Map<number, number>();
  list.forEach((dot, i) => {
    if (!i || !dot.area) return;
    const tall = dot.bottom - dot.top + 1,
      wide = dot.right - dot.left + 1;
    if (wide > tall * 2.2) return;
    let best = 0,
      least = Infinity;
    list.forEach((p, j) => {
      if (!j || j === i || !p.area || p.area < dot.area * 1.3 || !like(p.tone, dot.tone)) return;
      const height = p.bottom - p.top + 1,
        gap = Math.max(dot.top - p.bottom, p.top - dot.bottom),
        lean = (p.right - p.left + 1) * 0.35,
        mid = (dot.left + dot.right) / 2;
      if (tall > height * 0.5 || gap < -height * 0.1 || gap > height * 0.4 || mid < p.left - lean || mid > p.right + lean) return;
      if (gap < least) [best, least] = [j, gap];
    });
    if (!best) return;
    merged.set(i, best);
    const p = list[best]!;
    p.left = Math.min(p.left, dot.left);
    p.right = Math.max(p.right, dot.right);
    p.top = Math.min(p.top, dot.top);
    p.bottom = Math.max(p.bottom, dot.bottom);
    p.area += dot.area;
    dot.area = 0;
  });
  return merged;
}

/** Neighbours of one height and one colour are letters. Slanted ones overlap, so gaps are measured row by row. */
function findWords(list: Part[], of: Int32Array, w: number, least: number): void {
  const letters = list.map((_, i) => i).filter((i) => i && list[i]!.area > least * 4);
  letters.sort((a, b) => list[a]!.left + list[a]!.right - list[b]!.left - list[b]!.right);
  const rows = new Map<number, { left: Int32Array; right: Int32Array }>(),
    sides = (a: number) => {
      let r = rows.get(a);
      if (r) return r;
      const p = list[a]!,
        tall = p.bottom - p.top + 1;
      r = { left: new Int32Array(tall).fill(1e6), right: new Int32Array(tall).fill(-1e6) };
      for (let y = 0; y < tall; y++) {
        const at = (y + p.top) * w;
        for (let x = p.left; x <= p.right; x++)
          if (of[at + x] === a) {
            r.left[y] = Math.min(r.left[y]!, x);
            r.right[y] = x;
          }
      }
      rows.set(a, r);
      return r;
    },
    /** The narrowest place between two letters, also where they face each other at an angle, as A and Y do. */
    between = (a: number, b: number, tall: number) => {
      const p = list[a]!,
        q = list[b]!,
        out = sides(a).right,
        back = sides(b).left,
        reach = Math.round(tall * 0.3),
        step = Math.max(1, Math.round(tall / 40));
      let gap = Infinity;
      for (let y = 0; y < out.length; y += step)
        for (let d = -reach; d <= reach; d += step) {
          const z = back[y + p.top + d - q.top];
          if (z !== undefined && out[y]! >= 0 && z < 1e6) gap = Math.min(gap, Math.hypot(Math.max(0, z - out[y]!), d));
        }
      return gap;
    };
  /** The gaps of a line with its slant taken out, where letters such as A and Y reach into each other's room. */
  const upright = (row: number[]): number[] => {
    let best: number[] = [],
      least = Infinity;
    for (let lean = -0.1; lean <= 0.45; lean += 0.05) {
      const ends = row.map((a) => {
          const p = list[a]!,
            { left, right } = sides(a);
          let from = Infinity,
            to = -Infinity;
          for (let y = 0; y < left.length; y++) {
            if (right[y]! < 0) continue;
            from = Math.min(from, left[y]! + (y + p.top) * lean);
            to = Math.max(to, right[y]! + (y + p.top) * lean);
          }
          return [from, to] as const;
        }),
        wide = ends.reduce((s, [from, to]) => s + to - from, 0);
      if (wide < least) [least, best] = [wide, ends.slice(1).map(([from], i) => Math.max(0, from - ends[i]![1]))];
    }
    return best;
  };
  const next = new Map<number, { to: number; gap: number }>(),
    taken = new Set<number>();
  for (const a of letters) {
    const p = list[a]!,
      tall = p.bottom - p.top + 1;
    let best: { to: number; gap: number } | null = null;
    for (const b of letters) {
      const q = list[b]!,
        other = q.bottom - q.top + 1,
        both = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) + 1;
      if (
        a === b ||
        taken.has(b) ||
        q.left + q.right <= p.left + p.right ||
        both < Math.min(tall, other) * 0.6 ||
        Math.max(tall, other) > Math.min(tall, other) * 2
      )
        continue;
      if (q.left - p.right > tall * 1.2 || !like(p.tone, q.tone)) continue;
      const gap = between(a, b, tall);
      if (gap < (best?.gap ?? Infinity)) best = { to: b, gap };
    }
    if (best && best.gap < tall * 0.9) {
      next.set(a, best);
      taken.add(best.to);
    }
  }
  let word = 0,
    line = 0;
  const starts = letters.filter((a) => !taken.has(a) && next.has(a)).sort((a, b) => list[a]!.top - list[b]!.top);
  for (const a of starts) {
    const row = [a],
      gaps: number[] = [];
    for (let step = next.get(a); step; step = next.get(step.to)) {
      row.push(step.to);
      gaps.push(step.gap);
    }
    upright(row).forEach((v, n) => (gaps[n] = Math.min(gaps[n]!, v)));
    const wide = wordGap(gaps, Math.max(...row.map((i) => list[i]!.bottom - list[i]!.top + 1)));
    line++;
    word++;
    row.forEach((i, n) => {
      if (n && gaps[n - 1]! > wide) word++;
      list[i]!.line = line;
      list[i]!.word = word;
    });
  }
}

/** Gaps wider than this part words: where the gaps of a line fall into narrow ones and clearly wider ones. */
function wordGap(gaps: number[], tall: number): number {
  const sorted = gaps.slice().sort((a, b) => a - b);
  let cut = Infinity,
    most = 0;
  for (let i = 1; i < sorted.length; i++) {
    const jump = sorted[i]! - sorted[i - 1]!;
    if (jump > most) [cut, most] = [(sorted[i]! + sorted[i - 1]!) / 2, jump];
  }
  return most > tall * 0.07 ? cut : tall * 0.3;
}

/**
 * Letters set tightly, or a little blurred, run into each other at a few places. Returns where to cut them apart again:
 * through the necks between two pieces that are each about as tall as the whole.
 */
export function findNecks(label: Uint8Array, w: number, h: number, frame: number, ground: number, least: number, width: number): Uint8Array {
  const art = Uint8Array.from(label, (v) => (v === ground || v === frame ? 0 : 1)),
    cut = new Uint8Array(w * h),
    c = components(art, w, h, 1, undefined, false),
    deep = distanceTransform(art, w, h);
  const box = Array.from({ length: c.count + 1 }, () => [w, h, -1, -1] as [number, number, number, number]),
    widen = (b: [number, number, number, number], x: number, y: number) => {
      b[0] = Math.min(b[0], x);
      b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], x);
      b[3] = Math.max(b[3], y);
    };
  for (let i = 0; i < art.length; i++) if (c.labels[i]) widen(box[c.labels[i]!]!, i % w, Math.floor(i / w));

  for (let id = 1; id <= c.count; id++) {
    const [left, top, right, bottom] = box[id]!,
      tall = bottom - top + 1,
      bw = right - left + 1;
    if (c.area[id]! < least * 12 || tall < 24 || bw < tall * 0.7) continue;
    const mine = new Float32Array(bw * tall);
    let most = 0;
    for (let y = 0; y < tall; y++)
      for (let x = 0; x < bw; x++) {
        const i = (y + top) * w + x + left;
        if (c.labels[i] === id) most = Math.max(most, (mine[y * bw + x] = deep[i]!));
      }
    // What is left when the piece is pared down from all sides; the necks go first.
    let seeds: { of: Int32Array; keep: number[] } | null = null;
    const far = Math.min(tall * 0.07, most * 0.45);
    for (let r = 1; r <= far; r += Math.max(0.5, far / 10)) {
      const core = Uint8Array.from(mine, (v) => (v > r ? 1 : 0)),
        k = components(core, bw, tall, 1, undefined, false),
        spot = Array.from({ length: k.count + 1 }, () => [bw, tall, -1, -1] as [number, number, number, number]);
      for (let i = 0; i < core.length; i++) if (k.labels[i]) widen(spot[k.labels[i]!]!, i % bw, Math.floor(i / bw));
      const keep = spot
        .map((_, i) => i)
        .filter((i) => i && spot[i]![3] - spot[i]![1] + 1 > tall * 0.58 - 2 * r && k.area[i]! > (tall * tall) / 30)
        .sort((p, q) => spot[p]![0] + spot[p]![2] - spot[q]![0] - spot[q]![2]);
      const apart = keep.every((p, i) => !i || spot[p]![0] + spot[p]![2] - spot[keep[i - 1]!]![0] - spot[keep[i - 1]!]![2] > tall * 0.4);
      if (keep.length > 1 && apart && keep.length > (seeds?.keep.length ?? 1)) seeds = { of: Int32Array.from(k.labels), keep };
    }
    if (!seeds) continue;
    const { of, keep } = seeds;
    for (let i = 0; i < of.length; i++) of[i] = keep.indexOf(of[i]!) + 1;
    // The pieces grow back from their middle outwards, so that they meet in the necks.
    for (let t = most; t > 0; t -= 0.5) {
      let edge: number[] = [];
      for (let i = 0; i < of.length; i++) if (of[i]) edge.push(i);
      while (edge.length) {
        const then: number[] = [];
        for (const i of edge) {
          const x = i % bw;
          for (const j of [x ? i - 1 : -1, x < bw - 1 ? i + 1 : -1, i - bw, i + bw])
            if (j >= 0 && j < of.length && !of[j] && mine[j]! > t - 0.5 && mine[j]! > 0) {
              of[j] = of[i]!;
              then.push(j);
            }
        }
        edge = then;
      }
    }
    const reach = Math.max(1, Math.round(width));
    for (let y = 0; y < tall; y++)
      for (let x = 0; x < bw; x++) {
        const v = of[y * bw + x]!;
        if (!v) continue;
        near: for (let dy = 0; dy <= reach; dy++)
          for (let dx = -reach; dx <= reach; dx++) {
            if (dx * dx + dy * dy > reach * reach || x + dx < 0 || x + dx >= bw || y + dy >= tall) continue;
            const o = of[(y + dy) * bw + x + dx]!;
            if (o && o !== v) {
              cut[(y + top) * w + x + left] = 1;
              break near;
            }
          }
      }
  }
  return cut;
}
