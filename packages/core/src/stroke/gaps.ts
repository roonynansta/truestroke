import type { Gray } from '../types';
import { angleBetween, clamp, dist, smoothstep } from '../math';
import type { RawPath } from '../extract/trace';
import { sample } from '../extract/trace';

/** Two loose ends that might belong to one line. `end` 0 is the start of the line, 1 its finish. */
export interface GapCandidate {
  a: string;
  aEnd: 0 | 1;
  b: string;
  bEnd: 0 | 1;
  distance: number;
  /** Largest turn needed at either end, in radians. */
  bend: number;
  /** Ratio of the two line widths, 0..1. */
  widthMatch: number;
  /** 0..1: faint ink found in the photograph along the bridge. */
  evidence: number;
}

export interface RawStroke extends RawPath {
  id: string;
}

interface End {
  id: string;
  end: 0 | 1;
  x: number;
  y: number;
  dx: number;
  dy: number;
  w: number;
  /** Length of the line it ends. */
  long: number;
}

function endOf(s: RawStroke, end: 0 | 1): End {
  const p = s.points,
    n = p.length / 3;
  const at = (k: number) => (end ? n - 1 - k : k) * 3;
  const tip = at(0);
  // Direction over a couple of line widths, so the last wobble does not decide it.
  let k = 0,
    l = 0;
  const w = p[at(Math.min(n - 1, 3)) + 2]!;
  while (k < n - 1 && l < Math.max(8, w * 2.5)) {
    l += Math.hypot(p[at(k + 1)]! - p[at(k)]!, p[at(k + 1) + 1]! - p[at(k) + 1]!);
    k++;
  }
  const dx = p[tip]! - p[at(k)]!,
    dy = p[tip + 1]! - p[at(k) + 1]!,
    len = Math.hypot(dx, dy) || 1;
  let long = 0;
  for (let i = 3; i < p.length; i += 3) long += Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
  return { id: s.id, end, long, x: p[tip]!, y: p[tip + 1]!, dx: dx / len, dy: dy / len, w };
}

/** Lists every plausible break up to `reach` pixels, with evidence from the prepared scan. */
export function findGaps(strokes: RawStroke[], ink: Gray, reach: number): GapCandidate[] {
  const ends: End[] = [];
  for (const s of strokes) if (!s.closed && s.points.length >= 6) ends.push(endOf(s, 0), endOf(s, 1));
  const cell = Math.max(4, reach);
  const grid = new Map<string, number[]>();
  ends.forEach((e, i) => {
    const k = `${Math.floor(e.x / cell)},${Math.floor(e.y / cell)}`;
    const l = grid.get(k);
    if (l) l.push(i);
    else grid.set(k, [i]);
  });
  const out: GapCandidate[] = [];
  ends.forEach((p, i) => {
    const gx = Math.floor(p.x / cell),
      gy = Math.floor(p.y / cell);
    for (let yy = gy - 1; yy <= gy + 1; yy++)
      for (let xx = gx - 1; xx <= gx + 1; xx++)
        for (const j of grid.get(`${xx},${yy}`) ?? []) {
          if (j <= i) continue;
          const q = ends[j]!;
          const d = dist(p, q);
          if (d > reach || (p.id === q.id && d < 0.01)) continue;
          const vx = q.x - p.x,
            vy = q.y - p.y;
          const bend = d < 1.5 ? angleBetween(p.dx, p.dy, -q.dx, -q.dy) : Math.max(angleBetween(p.dx, p.dy, vx, vy), angleBetween(q.dx, q.dy, -vx, -vy));
          if (bend > 1.3) continue;
          let low = 255;
          const steps = Math.max(2, Math.ceil(d));
          const side = Math.max(1, Math.min(p.w, q.w) / 3);
          for (let k = 1; k < steps; k++) {
            const x = p.x + (vx * k) / steps,
              y = p.y + (vy * k) / steps;
            const nx = d ? (-vy / d) * side : 0,
              ny = d ? (vx / d) * side : 0;
            const v = Math.max(
              sample(ink.data, ink.width, ink.height, x, y),
              sample(ink.data, ink.width, ink.height, x + nx, y + ny),
              sample(ink.data, ink.width, ink.height, x - nx, y - ny),
            );
            if (v < low) low = v;
          }
          const evidence = smoothstep(6, 45, low);
          // Across blank paper only lines much longer than the break belong together; a short mark is a mark of its own.
          if (evidence < 0.35 && d > Math.max(2 * Math.max(p.w, q.w), 0.22 * Math.min(p.long, q.long))) continue;
          out.push({
            a: p.id,
            aEnd: p.end,
            b: q.id,
            bEnd: q.end,
            distance: d,
            bend,
            widthMatch: Math.min(p.w, q.w) / Math.max(p.w, q.w, 0.1),
            evidence,
          });
        }
  });
  return out;
}

/** 0..1: how strongly the evidence says these two ends are one interrupted line. */
export function gapScore(g: GapCandidate, maxGap: number): number {
  // A traced line stops a little short of its last ink, so the break is a little narrower than measured.
  if (g.distance > maxGap + 1.5) return 0;
  const near = 1 - smoothstep(0.25, 1.05, g.distance / Math.max(1, maxGap));
  const straight = 1 - smoothstep(0.12, 1.1, g.bend);
  const alike = smoothstep(0.3, 0.8, g.widthMatch);
  return clamp(straight * alike * (0.5 + 0.3 * near + 0.35 * g.evidence), 0, 1);
}

export interface JoinResult {
  strokes: (RawStroke & { sources: string[] })[];
  joined: number;
}

/** Joins lines across accepted gaps, best evidence first. Each loose end is used at most once. */
export function joinGaps(strokes: RawStroke[], gaps: GapCandidate[], maxGap: number, sensitivity: number): JoinResult {
  const need = 1 - (clamp(sensitivity, 0, 100) / 100) * 0.85;
  const accepted = gaps
    .map((g) => ({ g, s: gapScore(g, maxGap) }))
    .filter((x) => x.s > 0 && x.s >= need)
    .sort((p, q) => q.s - p.s);
  const link = new Map<string, { id: string; end: 0 | 1 }>();
  const byId = new Map(strokes.map((s) => [s.id, s]));
  let joined = 0;
  for (const { g } of accepted) {
    const ka = `${g.a}:${g.aEnd}`,
      kb = `${g.b}:${g.bEnd}`;
    if (link.has(ka) || link.has(kb) || !byId.has(g.a) || !byId.has(g.b)) continue;
    link.set(ka, { id: g.b, end: g.bEnd });
    link.set(kb, { id: g.a, end: g.aEnd });
    joined++;
  }
  if (!joined) return { strokes: strokes.map((s) => ({ ...s, sources: [s.id] })), joined };
  const done = new Set<string>();
  const out: JoinResult['strokes'] = [];
  const walk = (first: RawStroke, enter: 0 | 1) => {
    let cur = first,
      end = enter,
      closed = first.closed;
    let points: number[] = [];
    const sources: string[] = [];
    for (;;) {
      done.add(cur.id);
      sources.push(cur.id);
      const seg = end ? reversePoints(cur.points) : cur.points;
      points = points.length ? bridge(points, seg) : seg.slice();
      const out2 = link.get(`${cur.id}:${1 - end}`);
      if (!out2) break;
      if (out2.id === first.id && out2.end === enter) {
        closed = true;
        break;
      }
      if (done.has(out2.id)) break;
      cur = byId.get(out2.id)!;
      end = out2.end;
    }
    out.push({ id: first.id, points, closed, sources });
  };
  for (const s of strokes) if (!done.has(s.id) && (!link.has(`${s.id}:0`) || !link.has(`${s.id}:1`))) walk(s, link.has(`${s.id}:0`) ? 1 : 0);
  for (const s of strokes) if (!done.has(s.id)) walk(s, 0);
  return { strokes: out, joined };
}

export function reversePoints(p: number[]): number[] {
  const out: number[] = new Array(p.length);
  for (let i = 0, j = p.length - 3; j >= 0; i += 3, j -= 3) {
    out[i] = p[j]!;
    out[i + 1] = p[j + 1]!;
    out[i + 2] = p[j + 2]!;
  }
  return out;
}

/** Appends `b` to `a` with a smooth (Hermite) bridge that leaves and arrives in the lines' own directions. */
function bridge(a: number[], b: number[]): number[] {
  const p = endOf({ id: '', points: a, closed: false }, 1),
    q = endOf({ id: '', points: b, closed: false }, 0);
  const d = dist(p, q);
  const out = a.slice();
  const steps = Math.floor(d / 1.5);
  for (let k = 1; k < steps; k++) {
    const t = k / steps,
      t2 = t * t,
      t3 = t2 * t;
    const h0 = 2 * t3 - 3 * t2 + 1,
      h1 = t3 - 2 * t2 + t,
      h2 = -2 * t3 + 3 * t2,
      h3 = t3 - t2;
    out.push(h0 * p.x + h1 * p.dx * d + h2 * q.x - h3 * q.dx * d, h0 * p.y + h1 * p.dy * d + h2 * q.y - h3 * q.dy * d, p.w + (q.w - p.w) * t);
  }
  return out.concat(b);
}
