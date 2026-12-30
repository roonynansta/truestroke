import type { ProgressFn } from '../types';
import { noProgress } from '../types';
import type { VectorObject } from '../vector/object';
import type { GapCandidate, RawStroke } from './gaps';
import { joinGaps } from './gaps';
import { closestOn, joinThrough, straightenThrough, tidyEnds } from './ends';
import { flatLength } from './polyline';
import { median } from '../math';
import type { Samples } from './polyline';
import type { RawPath } from '../extract/trace';
import type { Path } from './bezier';
import type { RefineMetrics, RefineParams, RefineResult, SmoothLine } from './refine';
import { combineMetrics, fitLine, makeRound, pullEnd, refineLine, smoothLine, spanRound } from './refine';
import { between, isRound, meetsLine } from './circle';

type Meeting = ReturnType<typeof meetsLine>[number];

export interface Refinement {
  objects: VectorObject[];
  metrics: RefineMetrics | null;
  gapsJoined: number;
}

/** Re-corrects one object from its traced original. Objects without one are returned unchanged. */
export function refineObject(o: VectorObject, p: RefineParams, unit: number): { object: VectorObject; metrics: RefineMetrics | null } {
  if (!o.raw?.length) return { object: o, metrics: null };
  const parts = o.raw.map((r, i) => ({
    ...(o.kind === 'shape' ? refineLine(r, { ...p, round: false, widthMode: 'original', widthScale: 1 }, unit) : alone(r, o.paths[i], p, unit)),
    weight: flatLength(r.points, r.closed),
  }));
  return { object: { ...o, paths: parts.map((q) => q.path), edited: false }, metrics: combineMetrics(parts) };
}

/** Where one line runs into another, their ink lies side by side for a while and looks like one thick line. */
function thinMeeting(s: Samples, x: number, y: number): void {
  const mid = median(s.w),
    { n } = s;
  let k = 0,
    near = Infinity;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(s.x[i]! - x, s.y[i]! - y);
    if (d < near) {
      near = d;
      k = i;
    }
  }
  if (near > mid * 2) return;
  const slack = Math.round((mid * 2) / s.step),
    far = Math.round((mid * 24) / s.step);
  for (const dir of [1, -1])
    for (let i = 0, thin = 0; i < far && thin <= slack; i++) {
      const j = s.closed ? (k + dir * i + n * 2) % n : k + dir * i;
      if (j < 0 || j >= n) break;
      thin = s.w[j]! < mid * 1.15 ? thin + 1 : 0;
      s.w[j] = Math.min(s.w[j]!, mid * 1.08);
    }
}

/** One line without its neighbours. If it already is a part of a circle, it keeps the ends that were found for it. */
function alone(raw: RawPath, now: Path | undefined, p: RefineParams, unit: number): RefineResult {
  const a = now?.nodes[0],
    b = now?.nodes[now.nodes.length - 1];
  if (!p.round || !now || now.closed || !a || !b || !isRound(now)) return refineLine(raw, p, unit);
  const l = smoothLine(raw, p, unit);
  if (makeRound(l, p, unit, [true, true]) && !l.round!.whole) spanRound(l, a, b);
  return fitLine(l, p, unit);
}

function fitted(o: VectorObject, l: SmoothLine, p: RefineParams, unit: number): { object: VectorObject; metrics: RefineMetrics } {
  const { path, metrics } = fitLine(l, p, unit);
  return { object: { ...o, paths: [path], edited: false }, metrics };
}

/**
 * Refines a whole extraction.
 *
 * `previous` is the refined layer as the artist last left it. Lines they edited by hand are kept as
 * they are, and lines they deleted stay deleted.
 */
export function refineDrawing(
  extracted: VectorObject[],
  gaps: GapCandidate[],
  p: RefineParams,
  unit: number,
  previous?: VectorObject[],
  progress: ProgressFn = noProgress,
): Refinement {
  const present = previous && new Set(previous.flatMap((o) => o.sources ?? []));
  const kept = previous?.filter((o) => o.edited || !o.sources?.length) ?? [];
  const taken = new Set(kept.flatMap((o) => o.sources ?? []));
  const use = extracted.filter((o) => !taken.has(o.id) && (!present || present.has(o.id)));
  const lines = use.filter((o) => o.kind === 'stroke' && o.raw?.length === 1);
  const others = use.filter((o) => !(o.kind === 'stroke' && o.raw?.length === 1));
  const byId = new Map(extracted.map((o) => [o.id, o]));
  const raw: RawStroke[] = lines.map((o) => ({ id: o.id, ...o.raw![0]! }));
  const joined = p.gaps ? joinGaps(raw, gaps, p.maxGap, p.gapSensitivity) : { strokes: raw.map((r) => ({ ...r, sources: [r.id] })), joined: 0 };
  const style = new Map((previous ?? []).flatMap((o) => (o.sources ?? []).map((id) => [id, o] as const)));
  // Lines are corrected first and fitted later, because an end has to land on its neighbour as that one ends up.
  const tidy =
    p.tidyEnds && p.strength > 0
      ? tidyEnds(
          joinThrough(straightenThrough(joined.strokes), (a, b) => ({ ...a, sources: [...a.sources, ...b.sources] })),
          { reach: 34 * unit, tail: 75 * unit },
        )
      : null;
  const strokes = tidy?.lines ?? joined.strokes;
  const smooth: SmoothLine[] = tidy ? strokes.map((s, i) => smoothLine(s, p, unit, [!!tidy.rests[i]![0], !!tidy.rests[i]![1]])) : [];
  if (tidy) {
    const flat = (l: SmoothLine) => {
      const out: number[] = [];
      for (let i = 0; i < l.after.n; i++) out.push(l.after.x[i]!, l.after.y[i]!, 0);
      return { points: out, closed: l.after.closed };
    };
    // A circle that runs behind something ends where it meets that, on both sides, or it is left as it was drawn.
    const drawnSweep: number[] = [];
    const seat = (i: number): boolean => {
      const l = smooth[i]!,
        c = l.round!,
        from = l.before,
        [from0, to0] = tidy.rests[i]!.map((rest, end) => {
          const k = end ? from.n - 1 : 0;
          return meetsLine(c, smooth[rest!.on]!.after, from.x[k]!, from.y[k]!, Math.max(30 * unit, c.r * 0.6));
        }) as [Meeting[], Meeting[]];
      // Of the places where it could start and stop, the two that show as much of the circle as was drawn.
      let best: [Meeting, Meeting] | null = null,
        least = Infinity;
      for (const a of from0)
        for (const b of to0) {
          const cost = a.d + b.d + 2 * c.r * Math.abs(Math.abs(between(c, a.x, a.y, b.x, b.y).sweep) - Math.abs(drawnSweep[i]!));
          if (Math.hypot(a.x - b.x, a.y - b.y) > 2 * unit && cost < least) {
            least = cost;
            best = [a, b];
          }
        }
      if (!best) return false;
      spanRound(l, ...best);
      return true;
    };
    smooth.forEach((l, i) => {
      const [a, b] = tidy.rests[i]!,
        drawn = { ...l };
      if (!makeRound(l, p, unit, [!!a, !!b]) || l.round!.whole) return;
      drawnSweep[i] = l.round!.sweep;
      if (!seat(i)) {
        delete l.round;
        Object.assign(l, drawn);
      }
    });
    // Twice, since the line an end rests on may itself have been moved by its own ends.
    for (let round = 0; round < 2; round++)
      tidy.rests.forEach((r, i) =>
        r.forEach((rest, end) => {
          const l = smooth[i]!;
          if (!rest || l.round) return;
          const k = end ? l.after.n - 1 : 0,
            q = closestOn(flat(smooth[rest.on]!), l.after.x[k]!, l.after.y[k]!);
          if (q.d > 0.05 && q.d < 30 * unit) pullEnd(l, end as 0 | 1, q.x, q.y, 40 * unit);
        }),
      );
    smooth.forEach((l, i) => l.round && !l.round.whole && seat(i));
    tidy.rests.forEach((r, i) =>
      r.forEach((rest, end) => {
        const l = smooth[i]!.after;
        if (rest && !l.closed) thinMeeting(smooth[rest.on]!.after, l.x[end ? l.n - 1 : 0]!, l.y[end ? l.n - 1 : 0]!);
      }),
    );
  }
  const objects: VectorObject[] = [];
  const metrics: { metrics: RefineMetrics; weight: number }[] = [];
  const all = [
    ...others.map((o) => ({ base: o, raw: o.raw ?? [], sources: [o.id], line: undefined as SmoothLine | undefined })),
    ...strokes.map((s, i) => ({ base: byId.get(s.id)!, raw: [{ points: s.points, closed: s.closed }], sources: s.sources, line: smooth[i] })),
  ];
  all.forEach((item, i) => {
    const look = style.get(item.sources[0]!) ?? item.base;
    const source: VectorObject = {
      ...item.base,
      id: `r_${item.base.id}`,
      raw: item.raw,
      sources: item.sources,
      color: look.color,
      opacity: look.opacity,
      visible: look.visible,
      locked: false,
    };
    const r = item.line ? fitted(source, item.line, p, unit) : refineObject(source, p, unit);
    objects.push(r.object);
    if (r.metrics) metrics.push({ metrics: r.metrics, weight: item.raw.reduce((s, q) => s + flatLength(q.points, q.closed), 0) });
    if (i % 50 === 0) progress('Refining strokes', i / all.length);
  });
  progress('Strokes refined', 1);
  return { objects: [...objects, ...kept], metrics: combineMetrics(metrics), gapsJoined: joined.joined };
}
