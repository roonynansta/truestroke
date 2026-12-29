import type { Gray, ProgressFn, Raster } from '../types';
import { noProgress } from '../types';
import { clamp, createId, lerp, median, round2 } from '../math';
import { estimateBackground, forEachBackground } from '../image/background';
import { boxBlur, gaussianBlur, histogram, otsu, percentile, toGray } from '../image/ops';
import type { GapCandidate } from '../stroke/gaps';
import { findGaps } from '../stroke/gaps';
import { pixelUnit, traceLine } from '../stroke/refine';
import type { VectorObject } from '../vector/object';
import { createObject } from '../vector/object';
import { groupLoops, traceContours } from './contours';
import type { InkThresholds } from './mask';
import { components, distanceTransform, fillPinholes, hysteresis, removeSpecks } from './mask';
import { skeletonize } from './skeleton';
import type { RawPath, TraceStats } from './trace';
import { sample, traceSkeleton } from './trace';

export type ExtractMode = 'pencil' | 'ink' | 'technical' | 'fine' | 'rough' | 'custom';
export type ExtractStrategy = 'centerline' | 'outline';

export interface ExtractParams {
  mode: ExtractMode;
  /** `centerline`: editable strokes. `outline`: filled shapes that follow the edges of the ink. */
  strategy: ExtractStrategy;
  /** 0..100: how light a mark may be and still start a line. */
  sensitivity: number;
  /** 0..100: how far a line is followed as it fades. */
  faint: number;
  /** 0..100: blends grain and double passes before tracing. */
  blend: number;
  /** 0..100: size of specks that are ignored. */
  specks: number;
  /** 0..100: shortest line kept. */
  minLength: number;
  /** 0..100: side twigs trimmed from lines. */
  spurs: number;
  /** Follow lines straight through crossings. */
  joinCrossings: boolean;
  /** Turn filled-in areas into shapes instead of tracing their middles. */
  solidAreas: boolean;
  /** Pale lines stay pale: each stroke's opacity follows how dark it was drawn. */
  keepTone: boolean;
  color: string;
}

type ModeSettings = Omit<ExtractParams, 'mode' | 'strategy' | 'color'>;

/** Tuned against the drawings in tests/fixtures; see docs/ENGINE.md for the measurements. */
export const EXTRACT_MODES: Record<Exclude<ExtractMode, 'custom'>, ModeSettings> = {
  pencil: { sensitivity: 58, faint: 65, blend: 45, specks: 35, minLength: 25, spurs: 55, joinCrossings: true, solidAreas: true, keepTone: true },
  ink: { sensitivity: 45, faint: 45, blend: 18, specks: 30, minLength: 15, spurs: 50, joinCrossings: true, solidAreas: true, keepTone: false },
  technical: { sensitivity: 50, faint: 55, blend: 25, specks: 45, minLength: 35, spurs: 65, joinCrossings: true, solidAreas: true, keepTone: false },
  fine: { sensitivity: 64, faint: 70, blend: 8, specks: 18, minLength: 10, spurs: 35, joinCrossings: true, solidAreas: true, keepTone: true },
  rough: { sensitivity: 48, faint: 50, blend: 85, specks: 60, minLength: 50, spurs: 80, joinCrossings: true, solidAreas: false, keepTone: true },
};

export const DEFAULT_EXTRACT: ExtractParams = { mode: 'pencil', strategy: 'centerline', color: '#1c1b1a', ...EXTRACT_MODES.pencil };

export interface ExtractStats extends TraceStats {
  strokes: number;
  shapes: number;
  specksRemoved: number;
  threshold: number;
  medianWidth: number;
}

export interface Extraction {
  width: number;
  height: number;
  objects: VectorObject[];
  gaps: GapCandidate[];
  stats: ExtractStats;
}

/** Darkness of every pixel relative to the paper around it: 0 is paper, 255 is black. */
export function inkMap(gray: Gray): Gray {
  const { width: w, height: h, data } = gray;
  const bg = estimateBackground(gray);
  const out = new Uint8Array(w * h);
  forEachBackground(bg, w, h, (i, b) => {
    const v = 255 - (data[i]! * 255) / Math.max(b, 20);
    out[i] = v > 0 ? v : 0;
  });
  return { width: w, height: h, data: out };
}

export function chooseThresholds(ink: Gray, local: Float32Array, p: ExtractParams): InkThresholds {
  const hist = histogram(ink.data);
  const mid = percentile(hist, 0.5);
  const noise = Math.max(1.5, percentile(hist, 0.8) - mid);
  const floor = clamp(mid + noise * 2.5, 6, 90);
  const split = clamp(otsu(hist, Math.round(floor)), 24, 200);
  const high = clamp(split * lerp(1.35, 0.3, p.sensitivity / 100), floor + 4, 235);
  const low = clamp(high * lerp(0.95, 0.35, p.faint / 100), floor, high);
  // Spread of the paper's own grain, taken from the pale side where there is no ink.
  const c = new Uint32Array(256);
  for (let i = 0; i < local.length; i += 3) if (ink.data[i]! < floor) c[Math.min(255, Math.round(Math.abs(ink.data[i]! - local[i]!) * 4))]!++;
  const grain = Math.max(0.8, percentile(c, 0.68) / 4);
  const lineHigh = Math.max(grain * lerp(16, 5, p.sensitivity / 100), lerp(40, 5, p.sensitivity / 100));
  return { high, low, lineHigh, lineLow: lineHigh * lerp(0.95, 0.35, p.faint / 100) };
}

/** Extracts the artist's lines from a prepared scan. */
export function extractDrawing(scan: Raster, p: ExtractParams, progress: ProgressFn = noProgress): Extraction {
  const { width: w, height: h } = scan;
  const unit = pixelUnit(w, h);
  progress('Separating ink from paper', 0.05);
  const ink = inkMap(toGray(scan));
  const soft = gaussianBlur(ink, Math.min(6, lerp(0, 2.6, p.blend / 100) * Math.max(0.6, unit)));
  progress('Finding lines', 0.2);
  const around = boxBlur(Float32Array.from(soft.data), w, h, Math.round(9 * Math.max(0.6, unit)));
  const t = chooseThresholds(soft, around, p);
  const { low, high } = t;
  const mask = hysteresis(soft, around, t);
  progress('Removing specks', 0.3);
  const minArea = Math.round(lerp(2, 130, Math.pow(p.specks / 100, 2)) * unit * unit) + 2;
  const specksRemoved = removeSpecks(mask, soft, minArea, Math.min(high, t.lineHigh * 1.5));
  fillPinholes(mask, w, h, Math.round((3 + (p.blend / 100) * 22) * unit * unit));

  const stats: ExtractStats = { strokes: 0, shapes: 0, specksRemoved, threshold: Math.round(high), medianWidth: 0, endpoints: 0, junctions: 0, prunedSpurs: 0 };
  const objects: VectorObject[] = [];
  let gaps: GapCandidate[] = [];

  if (p.strategy === 'outline') {
    progress('Following outlines', 0.5);
    objects.push(...outlineShapes(mask, soft, low, high, minArea, unit, p.color));
  } else {
    progress('Measuring thickness', 0.4);
    const dt = distanceTransform(mask, w, h);
    if (p.solidAreas) {
      const solid = splitSolids(mask, dt, w, h, unit);
      if (solid) {
        objects.push(...outlineShapes(solid.solid, soft, low, high, minArea, unit, p.color));
        dt.set(distanceTransform(mask, w, h));
      }
    }
    progress('Thinning to centre lines', 0.5);
    const skeleton = skeletonize(mask, w, h);
    progress('Tracing strokes', 0.7);
    const minLength = lerp(2, 60, Math.pow(p.minLength / 100, 1.5)) * unit;
    const traced = traceSkeleton(skeleton, dt, ink, { spur: lerp(0.2, 2.2, p.spurs / 100), joinCrossings: p.joinCrossings, minLength });
    Object.assign(stats, traced.stats);
    const lines = traced.paths.map((r) => ({ ...r, id: createId('s'), points: r.points.map(round2) }));
    progress('Building editable strokes', 0.8);
    const tones = p.keepTone ? lines.map((l) => lineTone(l.points, ink)) : [];
    const darkest = Math.max(1, ...tones);
    lines.forEach((r, i) => {
      const raw: RawPath = { points: r.points, closed: r.closed };
      objects.push(
        createObject({
          id: r.id,
          kind: 'stroke',
          paths: [traceLine(raw, unit)],
          raw: [raw],
          sources: [r.id],
          color: p.color,
          origin: 'scan',
          opacity: p.keepTone ? round2(clamp((tones[i]! / darkest) * 1.1, 0.25, 1)) : 1,
        }),
      );
    });
    progress('Checking gaps', 0.95);
    gaps = findGaps(lines, ink, 60 * unit);
    const widths = lines.map((l) => median(l.points.filter((_, i) => i % 3 === 2)));
    stats.medianWidth = round2(median(widths));
  }
  stats.strokes = objects.filter((o) => o.kind === 'stroke').length;
  stats.shapes = objects.length - stats.strokes;
  progress('Lines extracted', 1);
  return { width: w, height: h, objects, gaps, stats };
}

/** Typical darkness along a traced line. */
function lineTone(points: number[], ink: Gray): number {
  const v: number[] = [];
  for (let i = 0; i < points.length; i += 9) v.push(sample(ink.data, ink.width, ink.height, points[i]!, points[i + 1]!));
  return median(v);
}

/**
 * Moves areas much wider than the drawing's usual line out of `mask` (an opening by a disc).
 * Returns null when nothing is wide enough.
 */
export function splitSolids(mask: Uint8Array, dt: Float32Array, w: number, h: number, unit: number): { solid: Uint8Array } | null {
  const ridge: number[] = [];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x,
        d = dt[i]!;
      if (d > 0 && d >= dt[i - 1]! && d >= dt[i + 1]! && d >= dt[i - w]! && d >= dt[i + w]!) ridge.push(d);
    }
  if (!ridge.length) return null;
  const limit = Math.max(median(ridge) * 3, 7 * unit);
  const core = new Uint8Array(w * h);
  for (let i = 0; i < dt.length; i++) if (dt[i]! > limit) core[i] = 1;
  // A long, even core is a bold line; a compact one is a filled area.
  const parts = components(core, w, h);
  const depth = new Float32Array(parts.count + 1);
  for (let i = 0; i < dt.length; i++) {
    const l = parts.labels[i]!;
    if (l && dt[i]! > depth[l]!) depth[l] = dt[i]!;
  }
  const outsideCore = new Uint8Array(w * h).fill(1);
  let cores = 0;
  for (let i = 0; i < dt.length; i++) {
    const l = parts.labels[i]!;
    if (l && parts.extent[l]! < depth[l]! * 7) {
      outsideCore[i] = 0;
      cores++;
    }
  }
  if (cores < limit) return null;
  const toCore = distanceTransform(outsideCore, w, h, false);
  const solid = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) if (mask[i] && toCore[i]! <= limit + 1.5) solid[i] = 1;
  // A bulge in a bold line runs on into ink of nearly its own width. Give those back.
  const lumps = components(solid, w, h);
  const deep = new Float32Array(lumps.count + 1),
    arm = new Float32Array(lumps.count + 1);
  const r = Math.ceil(limit * 0.5) + 2;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x,
        l = lumps.labels[i]!;
      if (!l) continue;
      if (dt[i]! > deep[l]!) deep[l] = dt[i]!;
      if (toCore[i]! < limit) continue;
      for (const [dx, dy] of [
        [r, 0],
        [-r, 0],
        [0, r],
        [0, -r],
      ] as const) {
        const xx = x + dx,
          yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (mask[j] && !solid[j] && dt[j]! > arm[l]!) arm[l] = dt[j]!;
      }
    }
  let any = false;
  for (let i = 0; i < mask.length; i++) {
    const l = lumps.labels[i]!;
    if (!l) continue;
    if (arm[l]! > limit * 0.6 && deep[l]! < limit * 2.2) solid[i] = 0;
    else {
      mask[i] = 0;
      any = true;
    }
  }
  if (!any) return null;
  // Corners the disc could not reach belong to the area, not to a line of their own.
  const rest = components(mask, w, h);
  const touches = new Uint8Array(rest.count + 1);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (rest.labels[i] && (solid[i - 1] || solid[i + 1] || solid[i - w] || solid[i + w])) touches[rest.labels[i]!] = 1;
    }
  for (let i = 0; i < mask.length; i++) {
    const l = rest.labels[i]!;
    if (l && touches[l] && rest.area[l]! < limit * limit) {
      mask[i] = 0;
      solid[i] = 1;
    }
  }
  return { solid };
}

/** Traces the edges of every region at half its own darkness, so faint marks do not grow thicker. */
function outlineShapes(mask: Uint8Array, ink: Gray, low: number, high: number, minArea: number, unit: number, color: string): VectorObject[] {
  const { width: w, height: h } = ink;
  const c = components(mask, w, h, 1, ink.data);
  const level = Float32Array.from(c.peak, (v) => 128 / clamp(v * 0.5, low, Math.max(low, high)));
  const field = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let l = c.labels[i]!;
      // One extra pixel around each region gives the edge its sub-pixel position.
      if (!l) {
        if (x && c.labels[i - 1]) l = c.labels[i - 1]!;
        else if (x < w - 1 && c.labels[i + 1]) l = c.labels[i + 1]!;
        else if (y && c.labels[i - w]) l = c.labels[i - w]!;
        else if (y < h - 1 && c.labels[i + w]) l = c.labels[i + w]!;
      }
      if (l) field[i] = Math.min(255, ink.data[i]! * level[l]!);
    }
  const out: VectorObject[] = [];
  for (const group of groupLoops(traceContours(field, w, h, 128), minArea)) {
    const raw = group.map((loop): RawPath => {
      const points: number[] = [];
      for (let i = 0; i < loop.length; i += 2) points.push(round2(loop[i]!), round2(loop[i + 1]!), 0);
      return { points, closed: true };
    });
    const id = createId('s');
    out.push(createObject({ id, kind: 'shape', paths: raw.map((r) => traceLine(r, unit)), raw, sources: [id], color, origin: 'scan' }));
  }
  return out;
}
