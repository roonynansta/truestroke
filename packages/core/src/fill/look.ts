import type { Rect } from '../types';
import { distanceTransform } from '../extract/mask';
import type { LayerEdge, Trim } from '../vector/trim';
import type { VectorObject } from '../vector/object';
import { flatOf } from '../vector/object';
import type { FillStyle, Material } from './style';
import { fillStyle } from './style';
import type { Regions } from './regions';
import { regionObject } from './regions';
import type { Path } from '../stroke/bezier';

/** Two colours, from the lit top to the bottom of an area. */
export type Tones = readonly [string, string];

/** A set of colours for a whole logo. Every colour here is mixed for TrueStroke; none comes from an existing logo. */
export interface LogoTheme {
  id: string;
  name: string;
  /** The main word, and a second line of words. */
  letters: Tones;
  second: Tones;
  /** The ribbon or plate behind the words, and its folded ends. */
  banner: Tones;
  tail: Tones;
  frame: Tones;
  frameLook: Material;
  /** The large space at the back of the picture. */
  back: Tones;
  /** Something round, often a sun or a ball. */
  round: Tones;
  /** For all other areas, largest first: ground, hill, cool, hot, second cool, pale. */
  rest: readonly Tones[];
  line: string;
  edge: string;
  outer: string;
  /** The page behind the logo: middle and corners. */
  page: Tones;
}

export const LOGO_THEMES: readonly LogoTheme[] = [
  {
    id: 'blaze',
    name: 'Blaze',
    letters: ['#ffe552', '#ff8b12'],
    second: ['#ffffff', '#ffd49a'],
    banner: ['#ff5b45', '#b8122f'],
    tail: ['#c91c37', '#730b28'],
    frame: ['#ffdd70', '#c86f12'],
    frameLook: 'metal',
    back: ['#5b38cf', '#ff8d62'],
    round: ['#fff6ad', '#ffb21e'],
    rest: [
      ['#8d5be0', '#4a2aa3'],
      ['#c0704f', '#6d2a35'],
      ['#4cc3ea', '#1b62c4'],
      ['#ffb53d', '#e8401a'],
      ['#4fdcc8', '#148a9d'],
      ['#f6f2ff', '#b3abe0'],
    ],
    line: '#2a0f33',
    edge: '#7a1a3c',
    outer: '#220a2b',
    page: ['#6d44c4', '#1d0f42'],
  },
  {
    id: 'candy',
    name: 'Candy',
    letters: ['#ffffff', '#ffb4dc'],
    second: ['#fff28a', '#ffb62e'],
    banner: ['#ff74bd', '#d32a8c'],
    tail: ['#d83c97', '#8c1668'],
    frame: ['#7fe6ff', '#1f9be4'],
    frameLook: 'glossy',
    back: ['#b28bff', '#ffb7e4'],
    round: ['#fff7a6', '#ffc02c'],
    rest: [
      ['#8be9c4', '#21a98c'],
      ['#c7a6ff', '#7446dc'],
      ['#9be7ff', '#2f9de8'],
      ['#ffd86a', '#ff8f3a'],
      ['#ff9ecb', '#e5458f'],
      ['#ffffff', '#d5dcff'],
    ],
    line: '#43125c',
    edge: '#8a2aa8',
    outer: '#35104d',
    page: ['#8f5be8', '#34157a'],
  },
  {
    id: 'ocean',
    name: 'Ocean',
    letters: ['#ffffff', '#8fe3ff'],
    second: ['#ffe872', '#ff9f1f'],
    banner: ['#2fb8ff', '#1650cf'],
    tail: ['#1c67d6', '#0f2c86'],
    frame: ['#e9f3ff', '#7d9ccb'],
    frameLook: 'metal',
    back: ['#7fe3ff', '#1e7fe0'],
    round: ['#fff8b0', '#ffbf2f'],
    rest: [
      ['#45dcc0', '#0f8f97'],
      ['#6aa8ff', '#2947bf'],
      ['#9ff0ff', '#2aa3d8'],
      ['#ffb347', '#ee5a24'],
      ['#8de072', '#2b9a57'],
      ['#ffffff', '#bfe0ff'],
    ],
    line: '#0a1c4e',
    edge: '#123a96',
    outer: '#071238',
    page: ['#2a6fd6', '#0a1d5c'],
  },
  {
    id: 'jungle',
    name: 'Jungle',
    letters: ['#fff27a', '#f7a417'],
    second: ['#ffffff', '#d9f2a4'],
    banner: ['#7fd34a', '#22823a'],
    tail: ['#2f8f3e', '#114f2c'],
    frame: ['#e0a565', '#87491f'],
    frameLook: 'carved',
    back: ['#8fe6ff', '#d9f7b8'],
    round: ['#fff6a8', '#ffb52a'],
    rest: [
      ['#a4e05c', '#3c9a3d'],
      ['#d9955a', '#8a4a22'],
      ['#5fd3e8', '#1b7fb8'],
      ['#ffb83d', '#e8481c'],
      ['#5fd3c4', '#1b8b86'],
      ['#fbfff0', '#c4d9a5'],
    ],
    line: '#1f2a10',
    edge: '#5a3514',
    outer: '#17200b',
    page: ['#3f9a57', '#0d3b2c'],
  },
  {
    id: 'royal',
    name: 'Royal',
    letters: ['#fff0a0', '#e79a16'],
    second: ['#ffffff', '#dccbff'],
    banner: ['#a35bff', '#4f1fb0'],
    tail: ['#6a2cc9', '#321272'],
    frame: ['#ffe28a', '#b9711a'],
    frameLook: 'metal',
    back: ['#31248f', '#8f5ce8'],
    round: ['#fffbe0', '#f3cf74'],
    rest: [
      ['#6f8cff', '#2c3cc0'],
      ['#c39bff', '#6a3bd0'],
      ['#57cfc0', '#1a7f8c'],
      ['#ffb347', '#d8431f'],
      ['#e0559b', '#8c1d63'],
      ['#f6f1ff', '#b6a6e6'],
    ],
    line: '#1b0d40',
    edge: '#4a1f8f',
    outer: '#120830',
    page: ['#5a35b5', '#150b3a'],
  },
  {
    id: 'castle',
    name: 'Castle',
    letters: ['#fff6df', '#cdb58c'],
    second: ['#ffe07a', '#e98f1c'],
    banner: ['#ff9440', '#cf3f12'],
    tail: ['#c8430f', '#75210c'],
    frame: ['#c98a56', '#6d3d22'],
    frameLook: 'carved',
    back: ['#6fb9e8', '#dfeefa'],
    round: ['#ffeaa0', '#f2a72c'],
    rest: [
      ['#8fd857', '#33903a'],
      ['#c9a27a', '#7a4c2c'],
      ['#86c9f2', '#2f6fb8'],
      ['#ffb347', '#e04a1b'],
      ['#c9d2da', '#77848f'],
      ['#ffffff', '#c8d3dc'],
    ],
    line: '#2a1a14',
    edge: '#6b3a1d',
    outer: '#1c100c',
    page: ['#7a7280', '#2c2733'],
  },
];

export const AREA_ROLES = ['letter', 'second', 'hole', 'banner', 'tail', 'frame', 'back', 'round', 'rest'] as const;
export type AreaRole = (typeof AREA_ROLES)[number];
export interface Area {
  id: number;
  role: AreaRole;
  box: Rect;
  /** Pixels covered, and the widest distance to an edge. */
  size: number;
  deep: number;
  /** The area all around this one, or 0. */
  parent: number;
  /** Counts up within a role. */
  order: number;
}

/**
 * Works out what the areas of a sketched logo are likely to be: words, the plate behind them, its folded ends, the frame
 * and the space at the back. Only shape, size and place count, so a guess can be wrong; a tap changes any area.
 */
export function readAreas(r: Regions): Area[] {
  const { width: w, height: h, label } = r,
    n = r.size.length,
    box = Array.from({ length: n }, () => ({ x0: w, y0: h, x1: -1, y1: -1 })),
    size = new Float64Array(n),
    near = Array.from({ length: n }, () => new Map<number, number>()),
    same = new Uint8Array(w * h);
  const touch = (a: number, b: number) => {
    near[a]!.set(b, (near[a]!.get(b) ?? 0) + 1);
    near[b]!.set(a, (near[b]!.get(a) ?? 0) + 1);
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        a = label[i]!;
      if (!a) continue;
      const q = box[a]!;
      if (x < q.x0) q.x0 = x;
      if (x > q.x1) q.x1 = x;
      if (y < q.y0) q.y0 = y;
      if (y > q.y1) q.y1 = y;
      size[a]!++;
      const right = x < w - 1 ? label[i + 1]! : a,
        down = y < h - 1 ? label[i + w]! : a;
      if (right && right !== a) touch(a, right);
      if (down && down !== a) touch(a, down);
      same[i] = right === a && down === a ? 1 : 0;
    }
  const far = distanceTransform(same, w, h),
    deep = new Float64Array(n);
  for (let i = 0; i < far.length; i++) if (far[i]! > deep[label[i]!]!) deep[label[i]!] = far[i]!;
  const outside = (id: number) => id === 0 || r.open.has(id);
  const ids: number[] = [];
  for (let id = 1; id < n; id++) if (!outside(id) && size[id]! > 60) ids.push(id);
  const within = (a: number, b: number) => {
    const p = box[a]!,
      q = box[b]!;
    return p.x0 > q.x0 && p.y0 > q.y0 && p.x1 < q.x1 && p.y1 < q.y1;
  };
  const parent = new Int32Array(n);
  for (const id of ids) {
    const around = [...near[id]!.keys()].filter((q) => outside(q) || !within(q, id));
    if (around.length === 1) parent[id] = around[0]!;
  }
  const role = new Map<number, AreaRole>(),
    high = (id: number) => box[id]!.y1 - box[id]!.y0 + 1,
    wide = (id: number) => box[id]!.x1 - box[id]!.x0 + 1,
    midX = (id: number) => (box[id]!.x0 + box[id]!.x1) / 2,
    midY = (id: number) => (box[id]!.y0 + box[id]!.y1) / 2;

  // Words: islands of like height standing in a row on the same ground.
  const grounds = new Map<number, number[]>();
  for (const id of ids) if (parent[id]) grounds.set(parent[id]!, [...(grounds.get(parent[id]!) ?? []), id]);
  const rows: { ground: number; list: number[]; tall: number }[] = [];
  for (const [ground, list] of grounds) {
    if (list.length < 2) continue;
    const left = [...list].sort((a, b) => high(b) - high(a));
    while (left.length) {
      const first = left.shift()!,
        row = [first];
      for (let i = left.length - 1; i >= 0; i--) {
        const q = left[i]!;
        if (high(q) > high(first) * 0.5 && Math.abs(midY(q) - midY(first)) < high(first) * 0.6 && wide(q) < high(first) * 2.5) row.push(...left.splice(i, 1));
      }
      if (row.length >= 2) rows.push({ ground, list: row, tall: high(first) });
    }
  }
  // Holes come in rows as well; a row that sits inside a letter is not a word.
  const letters = new Set(rows.flatMap((q) => q.list));
  const words = rows.filter((q) => !letters.has(q.ground)).sort((a, b) => b.tall * b.list.length - a.tall * a.list.length);
  words.forEach((q, i) => q.list.forEach((id) => role.set(id, i ? 'second' : 'letter')));
  const isLetter = (id: number) => role.get(id) === 'letter' || role.get(id) === 'second';
  for (const id of ids) if (parent[id] && isLetter(parent[id]!) && !role.has(id)) role.set(id, 'hole');

  const banner = words.find((q) => !outside(q.ground))?.ground ?? 0;
  if (banner) {
    role.set(banner, 'banner');
    const b = box[banner]!,
      span = b.x1 - b.x0;
    for (const id of near[banner]!.keys())
      if (
        !role.has(id) &&
        ids.includes(id) &&
        size[id]! < size[banner]! * 0.5 &&
        (midX(id) < b.x0 + span * 0.12 || midX(id) > b.x1 - span * 0.12) &&
        high(id) < high(banner) * 2
      )
        role.set(id, 'tail');
  }
  // The frame: a long band along the outside. The pieces a ribbon cuts it into belong together.
  const all = ids.reduce(
      (q, id) => ({ x0: Math.min(q.x0, box[id]!.x0), y0: Math.min(q.y0, box[id]!.y0), x1: Math.max(q.x1, box[id]!.x1), y1: Math.max(q.y1, box[id]!.y1) }),
      {
        x0: w,
        y0: h,
        x1: 0,
        y1: 0,
      },
    ),
    whole = Math.max(1, (all.x1 - all.x0) * (all.y1 - all.y0));
  const atRim = (id: number) => [...near[id]!].some(([q, c]) => outside(q) && c > deep[id]! * 1.5);
  const long = (id: number) => size[id]! / (4 * deep[id]! * deep[id]! || 1);
  /** A frame has a picture in it; a letter that bends round a little space has not. */
  const holds = (id: number) => {
    const q = box[id]!;
    let s = 0;
    for (const o of ids) if (o !== id && midX(o) > q.x0 && midX(o) < q.x1 && midY(o) > q.y0 && midY(o) < q.y1) s += size[o]!;
    return s > size[id]! * 0.5;
  };
  const frame = ids
    .filter((id) => !role.has(id) && holds(id) && atRim(id) && long(id) > 5 && (wide(id) * high(id) > whole * 0.25 || size[id]! / (wide(id) * high(id)) < 0.4))
    .sort((a, b) => size[b]! - size[a]!)[0];
  if (frame) {
    role.set(frame, 'frame');
    for (const id of ids) if (!role.has(id) && atRim(id) && deep[id]! < deep[frame]! * 1.5 && size[id]! < size[frame]!) role.set(id, 'frame');
  }
  const open = ids.filter((id) => !role.has(id));
  const back = open.filter((id) => wide(id) * high(id) > whole * 0.12).sort((a, b) => wide(b) * high(b) - wide(a) * high(a))[0];
  // Only a frame makes the ground behind the picture a view; without one the largest shape is the thing itself.
  if (back && frame && open.length > 1) role.set(back, 'back');
  for (const id of open) if (!role.has(id) && size[id]! / (Math.PI * deep[id]! * deep[id]!) < 1.45) role.set(id, 'round');

  const count = new Map<AreaRole, number>(),
    given = new Map<number, number>();
  /** Two like shapes on either side of a third, such as the slopes of a hill, are one thing. */
  const twin = (id: number) =>
    [...given.keys()].find((q) => {
      const top = Math.max(box[q]!.y0, box[id]!.y0),
        end = Math.min(box[q]!.y1, box[id]!.y1);
      return (
        !role.has(q) &&
        !near[q]!.has(id) &&
        end - top > 0.75 * Math.max(high(q), high(id)) &&
        size[id]! > size[q]! * 0.5 &&
        [...near[id]!.keys()].some((m) => !outside(m) && !role.has(m) && near[q]!.has(m))
      );
    });
  /**
   * Which of the six other colours an area gets. The two largest are ground and hill. After that its place suggests one:
   * high up is pale like a cloud, upright is hot like a flame, low down is cool like water.
   */
  const used = new Set<number>();
  const place = (id: number): number => {
    if (used.size >= 6) used.clear();
    const q = box[id]!,
      y = ((q.y0 + q.y1) / 2 - all.y0) / Math.max(1, all.y1 - all.y0),
      wish = used.size < 2 ? [0, 1] : y < 0.32 ? [5, 3] : high(id) > wide(id) * 1.25 ? [3, 5] : y > 0.68 ? [2, 4] : [];
    const o = [...wish, 0, 1, 2, 3, 4, 5].find((v) => !used.has(v))!;
    used.add(o);
    return o;
  };
  return ids
    .sort((a, b) => size[b]! - size[a]!)
    .map((id) => {
      const k = role.get(id) ?? 'rest',
        like = k === 'rest' ? twin(id) : undefined,
        q = box[id]!,
        order = like !== undefined ? given.get(like)! : k === 'rest' ? place(id) : (count.get(k) ?? 0);
      if (like === undefined) count.set(k, (count.get(k) ?? 0) + 1);
      given.set(id, order);
      return { id, role: k, box: { x: q.x0, y: q.y0, width: wide(id), height: high(id) }, size: size[id]!, deep: deep[id]!, parent: parent[id]!, order };
    });
}

/** Paint for one area under a theme. */
export function areaPaint(a: Area, theme: LogoTheme): { color: string; fill: FillStyle } | null {
  const make = (material: Material, [color, color2]: Tones, more: Partial<FillStyle> = {}) => {
    const { color: _c, ...fill } = fillStyle(material);
    return { color, fill: { ...fill, color2, ...more } };
  };
  switch (a.role) {
    case 'letter':
      return make(theme.id === 'castle' ? 'carved' : 'glossy', theme.letters);
    case 'second':
      return make('glossy', theme.second);
    case 'banner':
      return make('glossy', theme.banner, { raise: 0.45, shine: 0.55 });
    case 'tail':
      return make('glossy', theme.tail, { raise: 0.4, shine: 0.35 });
    case 'frame':
      return make(theme.frameLook, theme.frame);
    case 'back':
      return make('sunk', theme.back);
    case 'round':
      return make('glossy', theme.round);
    case 'hole':
      // What shows through a letter is whatever lies behind the word, and that is painted already.
      return null;
    default:
      return make('glossy', theme.rest[a.order % theme.rest.length]!, { shine: 0.7 });
  }
}

/** The outlines of a shape without its holes. */
function outerLoops(paths: Path[]): Path[] {
  const loops = paths.map((p) => {
    const f = flatOf({ ...p }),
      n = f.length / 3;
    let a = 0,
      x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      a += f[i * 3]! * f[j * 3 + 1]! - f[j * 3]! * f[i * 3 + 1]!;
      x0 = Math.min(x0, f[i * 3]!);
      x1 = Math.max(x1, f[i * 3]!);
      y0 = Math.min(y0, f[i * 3 + 1]!);
      y1 = Math.max(y1, f[i * 3 + 1]!);
    }
    return { p, a: Math.abs(a), x0, y0, x1, y1 };
  });
  return loops.filter((q) => !loops.some((o) => o !== q && o.a > q.a && o.x0 <= q.x0 && o.y0 <= q.y0 && o.x1 >= q.x1 && o.y1 >= q.y1)).map((q) => q.p);
}

export interface LogoLook {
  /** Coloured areas, lowest first. */
  areas: VectorObject[];
  edge: LayerEdge;
}

/** Colours a whole sketch as a logo. `k` is document units per region pixel. */
export function logoLook(r: Regions, theme: LogoTheme, page: { width: number; height: number }, k: number): LogoLook {
  const list = readAreas(r),
    unit = Math.max(page.width, page.height) / 100;
  const rank: Record<AreaRole, number> = { back: 0, rest: 1, round: 1, frame: 2, tail: 3, banner: 4, hole: 5, second: 6, letter: 7 };
  const out: VectorObject[] = [];
  for (const a of [...list].sort((p, q) => rank[p.role] - rank[q.role])) {
    const p = areaPaint(a, theme);
    if (!p) continue;
    const word = a.role === 'letter' || a.role === 'second';
    const o = regionObject(r, a.id, k, { ...p, role: a.role, ...(word ? { trim: letterDepth(theme, a.box.height * k) } : {}) });
    if (!o) continue;
    // Islands are painted on top, so the ground under them goes on without a hole and catches no light around them.
    if (!word) o.paths = outerLoops(o.paths);
    out.push(o);
  }
  return { areas: out, edge: { color: theme.edge, width: unit * 1.15, drop: unit * 1.7, outer: { color: theme.outer, width: unit * 0.75 } } };
}

/** The block that makes a letter of this height stand up. */
export const letterDepth = (theme: LogoTheme, height: number): Trim => ({
  block: { color: theme.edge, x: 0, y: height * 0.11, edge: { color: theme.line, width: height * 0.045 } },
});
