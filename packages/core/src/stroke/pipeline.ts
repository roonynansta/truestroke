import type { ProgressFn } from '../types';
import { noProgress } from '../types';
import type { VectorObject } from '../vector/object';
import type { GapCandidate, RawStroke } from './gaps';
import { joinGaps } from './gaps';
import { flatLength } from './polyline';
import type { RefineMetrics, RefineParams } from './refine';
import { combineMetrics, refineLine } from './refine';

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
  const objects: VectorObject[] = [];
  const metrics: { metrics: RefineMetrics; weight: number }[] = [];
  const all = [
    ...others.map((o) => ({ base: o, raw: o.raw ?? [], sources: [o.id] })),
    ...joined.strokes.map((s) => ({ base: byId.get(s.id)!, raw: [{ points: s.points, closed: s.closed }], sources: s.sources })),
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
    const r = refineObject(source, p, unit);
    objects.push(r.object);
    if (r.metrics) metrics.push({ metrics: r.metrics, weight: item.raw.reduce((s, q) => s + flatLength(q.points, q.closed), 0) });
    if (i % 50 === 0) progress('Refining strokes', i / all.length);
  });
  progress('Strokes refined', 1);
  return { objects: [...objects, ...kept], metrics: combineMetrics(metrics), gapsJoined: joined.joined };
}
