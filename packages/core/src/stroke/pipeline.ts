import type { ProgressFn } from '../types';
import { noProgress } from '../types';
import type { VectorObject } from '../vector/object';
import type { GapCandidate, RawStroke } from './gaps';
import { joinGaps } from './gaps';
import { closestOn, joinThrough, straightenThrough, tidyEnds } from './ends';
import { flatLength } from './polyline';
import type { RefineMetrics, RefineParams, SmoothLine } from './refine';
import { combineMetrics, fitLine, pullEnd, refineLine, smoothLine } from './refine';

export interface Refinement {
  objects: VectorObject[];
  metrics: RefineMetrics | null;
  gapsJoined: number;
}

/** Re-corrects one object from its traced original. Objects without one are returned unchanged. */
export function refineObject(o: VectorObject, p: RefineParams, unit: number): { object: VectorObject; metrics: RefineMetrics | null } {
  if (!o.raw?.length) return { object: o, metrics: null };
  const parts = o.raw.map((r) => ({
    ...refineLine(r, o.kind === 'shape' ? { ...p, widthMode: 'original', widthScale: 1 } : p, unit),
    weight: flatLength(r.points, r.closed),
  }));
  return { object: { ...o, paths: parts.map((q) => q.path), edited: false }, metrics: combineMetrics(parts) };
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
  const smooth: SmoothLine[] = tidy ? strokes.map((s) => smoothLine(s, p, unit)) : [];
  if (tidy) {
    const flat = (l: SmoothLine) => {
      const out: number[] = [];
      for (let i = 0; i < l.after.n; i++) out.push(l.after.x[i]!, l.after.y[i]!, 0);
      return { points: out, closed: l.after.closed };
    };
    // Twice, since the line an end rests on may itself have been moved by its own ends.
    for (let round = 0; round < 2; round++)
      tidy.rests.forEach((r, i) =>
        r.forEach((rest, end) => {
          const l = smooth[i]!;
          if (!rest || l.after.closed) return;
          const k = end ? l.after.n - 1 : 0,
            q = closestOn(flat(smooth[rest.on]!), l.after.x[k]!, l.after.y[k]!);
          if (q.d > 0.05 && q.d < 30 * unit) pullEnd(l, end as 0 | 1, q.x, q.y, 40 * unit);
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
