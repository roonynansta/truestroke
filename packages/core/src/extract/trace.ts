import type { Gray, Point } from '../types';
import { lerp, median } from '../math';

/** One traced line: flat [x, y, width, x, y, width, ...] in pixel centres. */
export interface RawPath {
  points: number[];
  closed: boolean;
}

interface Edge {
  a: number;
  b: number;
  /** Pixel indices from node a to node b, both ends included. */
  px: number[];
  alive: boolean;
}

export interface TraceOptions {
  /** Side branches shorter than this many local line widths are thinning artefacts. */
  spur: number;
  /** Joins line pieces that continue straight through a crossing. */
  joinCrossings: boolean;
  /** Shortest line kept, in pixels. */
  minLength: number;
}

export interface TraceStats {
  endpoints: number;
  junctions: number;
  prunedSpurs: number;
}

/** Turns a one-pixel skeleton into long paths, following each line through its crossings. */
export function traceSkeleton(skel: Uint8Array, dt: Float32Array, ink: Gray, opt: TraceOptions): { paths: RawPath[]; stats: TraceStats } {
  const { width: w, height: h } = ink;
  const { nodeOf, nodes } = findNodes(skel, w);
  const edges = traceEdges(skel, w, nodeOf, nodes);
  const loops = traceRest(skel, w, nodeOf, nodes, edges);
  const width = (i: number) => Math.max(0.8, dt[i]! * 2 - 1);
  const pos = (i: number): Point => ({ x: i % w, y: (i / w) | 0 });

  const at: number[][] = nodes.map(() => []);
  edges.forEach((e, i) => {
    at[e.a]!.push(i);
    at[e.b]!.push(i);
  });
  const live = (n: number) => at[n]!.filter((i) => edges[i]!.alive);
  const nodeWidth = nodes.map((n) => {
    let m = 0;
    for (const i of n.px) m = Math.max(m, width(i));
    return m;
  });

  // Width of this drawing's usual line.
  const usual = median(edges.filter((e) => e.px.length > 12).map((e) => width(e.px[e.px.length >> 1]!)));

  // 1. Prune spurs, shortest first, so the longer arm of a tip survives.
  let prunedSpurs = 0;
  const free = (n: number) => live(n).length === 1 && !nodes[n]!.junction;
  const spurs = edges
    .map((_, i) => i)
    .filter((i) => edges[i]!.a !== edges[i]!.b)
    .sort((p, q) => edges[p]!.px.length - edges[q]!.px.length);
  for (const i of spurs) {
    const e = edges[i]!;
    const tipA = free(e.a),
      tipB = free(e.b);
    if (tipA === tipB) continue;
    const joint = tipA ? e.b : e.a;
    if (live(joint).length < 3) continue;
    const long = pathLength(e.px, w);
    if (long < nodeWidth[joint]! * opt.spur + 1.5) {
      // The outer half tells an arrow's barb or a letter's arm, as wide as a pen, from the sharp creases thinning makes.
      const half = tipA ? e.px.slice(0, Math.ceil(e.px.length / 2)) : e.px.slice(e.px.length >> 1),
        own = half.reduce((s, q) => s + width(q), 0) / Math.max(1, half.length);
      if (own >= usual * lerp(0.55, 0.95, opt.spur / 2.2) && long > nodeWidth[joint]! * 0.5 + own * lerp(0.3, 1.2, opt.spur / 2.2)) continue;

      e.alive = false;
      prunedSpurs++;
    }
  }

  // 2. Crossings of thick lines show up as two joints linked by a stub: merge them.
  const parent = nodes.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  if (opt.joinCrossings)
    for (const e of edges) {
      if (!e.alive || !nodes[e.a]!.junction || !nodes[e.b]!.junction) continue;
      if (pathLength(e.px, w) < Math.max(nodeWidth[e.a]!, nodeWidth[e.b]!) * 1.1 + 1) {
        const others = live(e.a).length + live(e.b).length - 2;
        if (e.a === e.b || others >= 4) {
          e.alive = false;
          parent[find(e.a)] = find(e.b);
        }
      }
    }

  // 3. At every joint, pair the arms that continue each other best.
  interface Arm {
    edge: number;
    end: 0 | 1;
    dx: number;
    dy: number;
    w: number;
  }
  const arms = new Map<number, Arm[]>();
  edges.forEach((e, i) => {
    if (!e.alive) return;
    for (const end of [0, 1] as const) {
      const n = find(end ? e.b : e.a);
      const list = arms.get(n) ?? [];
      list.push({ edge: i, end, ...armDirection(e.px, end, w, nodeWidth[end ? e.b : e.a]!, width) });
      arms.set(n, list);
    }
  });
  const next = new Map<string, { edge: number; end: 0 | 1 }>();
  const centre = new Map<number, Point>();
  for (const [n, list] of arms) {
    let sx = 0,
      sy = 0,
      c = 0;
    nodes.forEach((node, i) => {
      if (find(i) === n)
        for (const p of node.px) {
          sx += p % w;
          sy += (p / w) | 0;
          c++;
        }
    });
    centre.set(n, { x: sx / c, y: sy / c });
    if (list.length < 2) continue;
    const pairs: { i: number; j: number; cost: number }[] = [];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const p = list[i]!,
          q = list[j]!;
        const bend = Math.PI - Math.acos(Math.max(-1, Math.min(1, p.dx * q.dx + p.dy * q.dy)));
        const ratio = Math.abs(Math.log((p.w + 0.5) / (q.w + 0.5)));
        // Two arms are always one line; with more, only a gentle bend counts as a continuation.
        if (list.length === 2 || (opt.joinCrossings && bend < 0.8)) pairs.push({ i, j, cost: bend + ratio * 0.35 });
      }
    pairs.sort((p, q) => p.cost - q.cost);
    const used = new Set<number>();
    for (const { i, j } of pairs) {
      if (used.has(i) || used.has(j)) continue;
      used.add(i);
      used.add(j);
      const p = list[i]!,
        q = list[j]!;
      next.set(`${p.edge}:${p.end}`, q);
      next.set(`${q.edge}:${q.end}`, p);
    }
  }

  // 4. Walk the chains.
  const done = new Uint8Array(edges.length);
  const chains: { px: number[]; closed: boolean; joints: number[]; start: number | null; stop: number | null }[] = [];
  const walk = (first: number, enter: 0 | 1) => {
    const px: number[] = [],
      joints: number[] = [];
    let edge = first,
      end = enter,
      closed = false;
    for (;;) {
      done[edge] = 1;
      const e = edges[edge]!;
      const seg = end === 0 ? e.px : [...e.px].reverse();
      if (px.length) joints.push(px.length);
      for (const p of seg) if (px[px.length - 1] !== p) px.push(p);
      const out = next.get(`${edge}:${1 - end}`);
      if (!out) break;
      if (out.edge === first && out.end === enter) {
        closed = true;
        joints.push(px.length);
        break;
      }
      if (done[out.edge]) break;
      edge = out.edge;
      end = out.end;
    }
    const e0 = edges[first]!,
      e1 = edges[edge]!;
    chains.push({ px, closed, joints, start: closed ? null : find(enter ? e0.b : e0.a), stop: closed ? null : find(end ? e1.a : e1.b) });
  };
  edges.forEach((e, i) => {
    if (e.alive && !done[i]) {
      if (!next.has(`${i}:0`)) walk(i, 0);
      else if (!next.has(`${i}:1`)) walk(i, 1);
    }
  });
  edges.forEach((e, i) => {
    if (e.alive && !done[i]) walk(i, 0);
  });
  for (const px of loops) chains.push({ px, closed: true, joints: [], start: null, stop: null });

  // 5. Widths and sub-pixel positions.
  const paths: RawPath[] = [];
  for (const c of chains) {
    if (c.px.length < 2 || pathLength(c.px, w) + (width(c.px[0]!) + width(c.px[c.px.length - 1]!)) / 2 < opt.minLength) continue;
    const n = c.px.length;
    const ws = c.px.map(width);
    const near = new Uint8Array(n);
    const touch = (at2: number, node: number | null) => {
      const reach = Math.ceil((node === null ? ws[Math.min(at2, n - 1)]! : 0) * 0.75 + 2);
      for (let k = -reach; k <= reach; k++) {
        const j = c.closed ? (((at2 + k) % n) + n) % n : at2 + k;
        if (j >= 0 && j < n) near[j] = 1;
      }
    };
    for (const j of c.joints) touch(j, null);
    const ends = [c.start, c.stop].map((node) => node !== null && (arms.get(node)?.length ?? 0) > 1);
    if (ends[0]) for (let k = 0; k < Math.min(n, ws[0]! * 0.75 + 2); k++) near[k] = 1;
    if (ends[1]) for (let k = 0; k < Math.min(n, ws[n - 1]! * 0.75 + 2); k++) near[n - 1 - k] = 1;
    bridgeWidths(ws, near, c.closed);
    const pts: number[] = [];
    if (ends[0]) {
      const p = centre.get(c.start!)!;
      pts.push(p.x, p.y, ws[0]!);
    }
    for (let k = 0; k < n; k++) {
      const p = pos(c.px[k]!);
      if (near[k]) {
        pts.push(p.x, p.y, 0);
        continue;
      }
      const q = recentre(c.px, k, w, h, ws[k]!, ink.data, c.closed);
      ws[k] = q.width;
      pts.push(q.x, q.y, 0);
    }
    bridgeWidths(ws, near, c.closed);
    const first = ends[0] ? 1 : 0;
    for (let k = 0; k < n; k++) pts[(k + first) * 3 + 2] = ws[k]!;
    if (first) pts[2] = ws[0]!;
    if (ends[1]) {
      const p = centre.get(c.stop!)!;
      pts.push(p.x, p.y, ws[n - 1]!);
    }
    paths.push({ points: pts, closed: c.closed && n > 5 });
  }
  return { paths, stats: { endpoints: nodes.filter((n) => !n.junction).length, junctions: nodes.filter((n) => n.junction).length, prunedSpurs } };
}

function findNodes(s: Uint8Array, w: number) {
  const nodeOf = new Int32Array(s.length).fill(-1);
  const nodes: { px: number[]; junction: boolean }[] = [];
  const off = [-w, -w + 1, 1, w + 1, w, w - 1, -1, -w - 1];
  const kind = (i: number): number => {
    let n = 0,
      runs = 0;
    for (let k = 0; k < 8; k++) {
      const v = s[i + off[k]!]!;
      n += v;
      if (!v && s[i + off[(k + 1) % 8]!]) runs++;
    }
    if (n === 0) return 0;
    if (n === 1 || (runs === 1 && n === 2 && adjacentPair(s, i, off))) return 1;
    return runs >= 3 || n > 3 ? 3 : 2;
  };
  for (let i = 0; i < s.length; i++) {
    if (!s[i] || nodeOf[i] !== -1) continue;
    const k = kind(i);
    if (k === 1) {
      nodeOf[i] = nodes.length;
      nodes.push({ px: [i], junction: false });
    } else if (k === 3) {
      const id = nodes.length,
        px = [i];
      nodeOf[i] = id;
      for (let q = 0; q < px.length; q++)
        for (const o of off) {
          const j = px[q]! + o;
          if (s[j] && nodeOf[j] === -1 && kind(j) === 3) {
            nodeOf[j] = id;
            px.push(j);
          }
        }
      nodes.push({ px, junction: true });
    }
  }
  return { nodeOf, nodes };
}

function adjacentPair(s: Uint8Array, i: number, off: number[]): boolean {
  for (let k = 0; k < 8; k++) if (s[i + off[k]!] && s[i + off[(k + 1) % 8]!]) return true;
  return false;
}

function traceEdges(s: Uint8Array, w: number, nodeOf: Int32Array, nodes: { px: number[] }[]): Edge[] {
  const edges: Edge[] = [];
  // Straight neighbours first, so a walk never skips a pixel by cutting a corner.
  const off = [-w, 1, w, -1, -w + 1, w + 1, w - 1, -w - 1];
  const seen = new Uint8Array(s.length);
  nodes.forEach((node, id) => {
    for (const start of node.px)
      for (const o of off) {
        const first = start + o;
        if (!s[first] || nodeOf[first] === id) continue;
        if (nodeOf[first]! >= 0) {
          if (nodeOf[first]! > id) edges.push({ a: id, b: nodeOf[first]!, px: [start, first], alive: true });
          continue;
        }
        if (seen[first]) continue;
        const px = [start, first];
        seen[first] = 1;
        let cur = first,
          prev = start,
          stop = -1;
        while (stop < 0) {
          let hop = -1,
            joint = -1;
          for (const q of off) {
            const j = cur + q;
            if (!s[j] || j === prev) continue;
            if (nodeOf[j]! >= 0) {
              if (nodeOf[j] !== id || px.length > 2) {
                if (joint < 0) joint = j;
              }
            } else if (!seen[j] && hop < 0) hop = j;
          }
          if (joint >= 0) {
            px.push(joint);
            stop = nodeOf[joint]!;
          } else if (hop >= 0) {
            seen[hop] = 1;
            px.push(hop);
            prev = cur;
            cur = hop;
          } else break;
        }
        if (stop >= 0) edges.push({ a: id, b: stop, px, alive: true });
      }
  });
  // Drop duplicate one-step links between the same two joints.
  const key = new Set<string>();
  return edges.filter((e) => {
    if (e.px.length > 2) return true;
    const k = `${e.a}-${e.b}`;
    if (key.has(k)) return false;
    key.add(k);
    return true;
  });
}

/**
 * What the walks between joints did not reach: loops without any joint, and lines where a walk ran into a dead corner.
 * Only a line whose two ends touch is a loop; the others go back to the joints they start from.
 */
function traceRest(s: Uint8Array, w: number, nodeOf: Int32Array, nodes: { px: number[]; junction: boolean }[], edges: Edge[]): number[][] {
  const used = new Uint8Array(s.length);
  for (const e of edges) for (const p of e.px) used[p] = 1;
  const off = [-w, 1, w, -1, -w + 1, w + 1, w - 1, -w - 1];
  const loops: number[][] = [];
  const follow = (from: number): number[] => {
    const px: number[] = [];
    for (let cur = from; ;) {
      const hop = off.find((o) => s[cur + o] && !used[cur + o] && nodeOf[cur + o]! < 0);
      if (hop === undefined) return px;
      cur += hop;
      used[cur] = 1;
      px.push(cur);
    }
  };
  const joint = (p: number, not = -1) => off.map((o) => nodeOf[p + o]!).find((n) => n >= 0 && n !== not) ?? -1;
  for (let i = 0; i < s.length; i++) {
    if (!s[i] || used[i] || nodeOf[i]! >= 0) continue;
    used[i] = 1;
    const on = follow(i),
      px = [...follow(i).reverse(), i, ...on];
    if (px.length <= 5) continue;
    const first = px[0]!,
      last = px[px.length - 1]!,
      from = joint(first),
      to = joint(last);
    if (from < 0 && to < 0 && off.some((o) => first + o === last)) {
      loops.push(px);
      continue;
    }
    const end = (p: number, n: number) => (n >= 0 ? n : nodes.push({ px: [p], junction: false }) - 1);
    edges.push({ a: end(first, from), b: end(last, to), px, alive: true });
  }
  return loops;
}

function pathLength(px: number[], w: number): number {
  let l = 0;
  for (let i = 1; i < px.length; i++) {
    const d = Math.abs(px[i]! - px[i - 1]!);
    l += d === 1 || d === w ? 1 : d < w + 2 ? Math.SQRT2 : Math.hypot((px[i]! % w) - (px[i - 1]! % w), ((px[i]! / w) | 0) - ((px[i - 1]! / w) | 0));
  }
  return l;
}

/** Direction in which an arm leaves its joint, measured clear of the blob where the lines meet. */
function armDirection(px: number[], end: 0 | 1, w: number, joint: number, width: (i: number) => number) {
  const n = px.length;
  const at = (k: number) => px[end ? n - 1 - k : k]!;
  const from = Math.min(n - 1, Math.round(joint * 0.6));
  const to = Math.min(n - 1, from + Math.max(8, Math.round(joint * 2)));
  const a = at(to === from ? 0 : from),
    b = at(to);
  let dx = (b % w) - (a % w),
    dy = ((b / w) | 0) - ((a / w) | 0);
  const l = Math.hypot(dx, dy) || 1;
  dx /= l;
  dy /= l;
  const ws: number[] = [];
  for (let k = from; k <= to; k++) ws.push(width(at(k)));
  return { dx, dy, w: median(ws) };
}

/** Joints look wider than the lines that make them, so widths there are bridged from either side. */
function bridgeWidths(ws: number[], near: Uint8Array, closed: boolean): void {
  const n = ws.length;
  if (near.every((v) => v === 1)) {
    const m = Math.min(...ws);
    ws.fill(m);
    return;
  }
  for (let i = 0; i < n; i++) {
    if (!near[i]) continue;
    let l = i,
      r = i;
    while (near[(l + n) % n] && (closed || l >= 0)) l--;
    while (near[r % n] && (closed || r < n)) r++;
    const lv = closed || l >= 0 ? ws[(l + n) % n]! : null;
    const rv = closed || r < n ? ws[r % n]! : null;
    ws[i] = lv === null ? rv! : rv === null ? lv : lv + ((rv - lv) * (i - l)) / (r - l);
  }
}

/**
 * Moves a skeleton pixel onto the weighted centre of the ink across the line, and measures the
 * line's width there as (total ink) / (darkest ink), which ignores soft edges.
 */
function recentre(px: number[], k: number, w: number, h: number, width: number, ink: Uint8Array, closed: boolean): Point & { width: number } {
  const n = px.length;
  const pick = (j: number) => px[closed ? ((j % n) + n) % n : Math.max(0, Math.min(n - 1, j))]!;
  const a = pick(k - 4),
    b = pick(k + 4),
    c = px[k]!;
  let tx = (b % w) - (a % w),
    ty = ((b / w) | 0) - ((a / w) | 0);
  const l = Math.hypot(tx, ty);
  const x = c % w,
    y = (c / w) | 0;
  if (!l) return { x, y, width };
  tx /= l;
  ty /= l;
  const r = width / 2 + 1;
  let sum = 0,
    off = 0,
    peak = 0;
  for (let t = -r; t <= r; t += 0.5) {
    const v = sample(ink, w, h, x - ty * t, y + tx * t);
    sum += v;
    off += v * t;
    if (v > peak) peak = v;
  }
  if (sum < 1) return { x, y, width };
  const o = Math.max(-1.5, Math.min(1.5, off / sum));
  return { x: x - ty * o, y: y + tx * o, width: Math.max(0.6, Math.min(width + 1, (sum * 0.5) / peak)) };
}

export function sample(d: Uint8Array, w: number, h: number, x: number, y: number): number {
  const cx = Math.max(0, Math.min(w - 1.001, x)),
    cy = Math.max(0, Math.min(h - 1.001, y));
  const x0 = cx | 0,
    y0 = cy | 0,
    fx = cx - x0,
    fy = cy - y0;
  const i = y0 * w + x0,
    r = w > 1 ? 1 : 0,
    b = h > 1 ? w : 0;
  return (d[i]! * (1 - fx) + d[i + r]! * fx) * (1 - fy) + (d[i + b]! * (1 - fx) + d[i + b + r]! * fx) * fy;
}
