import type { Gray, ProgressFn, Raster } from '../types';
import { noProgress } from '../types';
import { clamp, createId, lerp, median, round2 } from '../math';
import type { InkChannels } from '../image/ink';
import { fromHex, inkChannels, inkDirection, inkDistance, inkStrength } from '../image/ink';
import { gaussianBlur, histogram, otsu, percentile } from '../image/ops';
import type { GapCandidate } from '../stroke/gaps';
import { findGaps } from '../stroke/gaps';
import { pixelUnit, traceLine } from '../stroke/refine';
import type { VectorObject } from '../vector/object';
import { createObject } from '../vector/object';
import { negative, negativeColor, traceArtwork } from './artwork';
import { colorByInk, gather, splitByPen } from './colors';
import { groupLoops, traceContours } from './contours';
import type { LineEvidence } from './evidence';
import { lineEvidence } from './evidence';
import type { InkThresholds } from './mask';
import type { Company } from './mask';
import { components, dilate, distanceTransform, fillPinholes, hysteresis, removeSpecks } from './mask';
import type { PrintedLines } from './rules';
import { beyondRules, findPrintedLines, removePrintedLines, RULE_STEP } from './rules';
import { simpleArtwork } from './simple';
import { skeletonize } from './skeleton';
import { findSurroundings } from './surroundings';
import type { RawPath, TraceStats } from './trace';
import { sample, traceSkeleton } from './trace';

export type ExtractMode = 'pencil' | 'ink' | 'technical' | 'fine' | 'rough' | 'logo' | 'custom';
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
  /** Colour for black and grey ink, or for every line when `colors` is 'one'. */
  color: string;
  /** Whether coloured pens keep their colour. */
  colors: 'drawn' | 'one';
  /** Printed lines of ruled or squared paper: removed when they are plain to see, always, or never. */
  printed: 'auto' | 'remove' | 'keep';
  /** Ignores a dark table, a hand or a knee around the page. */
  pageOnly: boolean;
  /** Inks to leave out, as the colours listed in `ExtractStats.inks`. */
  skipInks: string[];
  /** Traces even when most of the page would become ink, which is normally a sign of wrong settings. */
  dense: boolean;
  /** For logos: only the outline and one even colour inside it, however the original is shaded. */
  simple: boolean;
}

type ModeSettings = Omit<ExtractParams, 'mode' | 'strategy' | 'color' | 'colors' | 'printed' | 'pageOnly' | 'skipInks' | 'dense' | 'simple'>;

/** Tuned against the drawings in tests/fixtures; see docs/ENGINE.md for the measurements. */
export const EXTRACT_MODES: Record<Exclude<ExtractMode, 'custom'>, ModeSettings> = {
  pencil: { sensitivity: 58, faint: 65, blend: 45, specks: 35, minLength: 25, spurs: 55, joinCrossings: true, solidAreas: true, keepTone: true },
  ink: { sensitivity: 45, faint: 45, blend: 18, specks: 30, minLength: 15, spurs: 50, joinCrossings: true, solidAreas: true, keepTone: false },
  technical: { sensitivity: 50, faint: 55, blend: 25, specks: 45, minLength: 35, spurs: 65, joinCrossings: true, solidAreas: true, keepTone: false },
  fine: { sensitivity: 64, faint: 70, blend: 8, specks: 18, minLength: 10, spurs: 35, joinCrossings: true, solidAreas: true, keepTone: true },
  rough: { sensitivity: 48, faint: 50, blend: 85, specks: 60, minLength: 50, spurs: 80, joinCrossings: true, solidAreas: false, keepTone: true },
  // Traced by its own method, which only looks at `specks`; the rest is what line tracing would start from.
  logo: { sensitivity: 45, faint: 45, blend: 0, specks: 22, minLength: 15, spurs: 50, joinCrossings: true, solidAreas: true, keepTone: false },
};

export const DEFAULT_EXTRACT: ExtractParams = {
  mode: 'pencil',
  strategy: 'centerline',
  color: '#1c1b1a',
  colors: 'drawn',
  printed: 'auto',
  pageOnly: true,
  skipInks: [],
  dense: false,
  simple: false,
  ...EXTRACT_MODES.pencil,
};

export interface ExtractStats extends TraceStats {
  strokes: number;
  shapes: number;
  specksRemoved: number;
  threshold: number;
  medianWidth: number;
  /** Printed lines taken out of the picture. */
  printedLines: number;
  /** Pens found in the drawing, most used first. */
  inks: { color: string; strokes: number; skipped: boolean }[];
  /** Per cent of the page that would have become ink, when that was too much to be a drawing; otherwise 0. */
  flooded: number;
  /** 1 when nothing was traced because lines came out as thick as wide areas of colour; otherwise 0. */
  blobs: number;
}

/** Lines this thick, as a share of the picture's long side, are areas of colour. Bold markers reach about 0.03. */
const BLOB = 0.07;

/** Drawings leave most of the page empty. The densest test drawing covers a quarter of it. */
const TOO_MUCH = 0.45;

export interface Extraction {
  width: number;
  height: number;
  objects: VectorObject[];
  gaps: GapCandidate[];
  stats: ExtractStats;
  /** Colour the art sits on, where the tracing found it. */
  ground?: string;
}

/** Strength of the marks at every pixel relative to the paper around it: 0 is paper, 255 is black. */
export const inkMap = (scan: Raster): Gray => inkStrength(inkChannels(scan));

export function chooseThresholds(ink: Gray, lines: LineEvidence, p: ExtractParams): InkThresholds {
  const hist = histogram(ink.data);
  const mid = percentile(hist, 0.5);
  const noise = Math.max(1.5, percentile(hist, 0.8) - mid);
  const floor = clamp(mid + noise * 2.5, 6, 90);
  const split = clamp(otsu(hist, Math.round(floor)), 60, 200);
  const high = clamp(split * lerp(1.35, 0.3, p.sensitivity / 100), floor + 4, 235);
  const low = clamp(high * lerp(0.95, 0.35, p.faint / 100), floor, high);
  // A line starts where the evidence is far beyond what blank paper gives, and goes on at less.
  const step = Math.max(lines.spread * lerp(17, 4.5, p.sensitivity / 100), lerp(30, 1.5, Math.sqrt(p.sensitivity / 100)));
  const lineHigh = lines.base + step;
  return { high, low, lineHigh, lineLow: lines.base + step * lerp(0.95, 0.3, p.faint / 100) };
}

/**
 * Extracts the artist's lines from a prepared scan. `lightOnDark` is for chalk, white pencil and other
 * art that is lighter than what it is drawn on.
 */
export function extractDrawing(scan: Raster, p: ExtractParams, progress: ProgressFn = noProgress, lightOnDark = false): Extraction {
  if (p.mode === 'logo') return extractArtwork(scan, p, progress);
  if (!lightOnDark) return extractLinesOnPaper(scan, p, progress);
  // Light marks on a dark ground are dark marks on paper in the negative, colours included.
  const out = extractLinesOnPaper(
    negative(scan),
    { ...p, color: LIGHT_AS_DARK, skipInks: p.skipInks.map((c) => (c === LIGHT ? LIGHT_AS_DARK : negativeColor(c))) },
    progress,
  );
  const back = (c: string) => (c === LIGHT_AS_DARK ? LIGHT : negativeColor(c));
  return {
    ...out,
    objects: out.objects.map((o) => ({ ...o, color: back(o.color) })),
    stats: { ...out.stats, inks: out.stats.inks.map((k) => ({ ...k, color: back(k.color) })) },
  };
}
/** Chalk and white pencil. */
const LIGHT = '#ffffff';
const LIGHT_AS_DARK = '#000000';

function extractArtwork(scan: Raster, p: ExtractParams, progress: ProgressFn): Extraction {
  const { width: w, height: h } = scan,
    unit = pixelUnit(w, h),
    minArea = Math.round(lerp(4, 300, Math.pow(p.specks / 100, 2)) * unit * unit) + 3;
  const art = p.simple
    ? simpleArtwork(scan, (c) => p.skipInks.some((s) => Math.hypot(...fromHex(s).map((v, k) => v - c[k]!)) < 12), progress)
    : traceArtwork(scan, { minArea, skip: p.skipInks, color: p.colors === 'one' ? p.color : null }, progress);
  progress('Lines extracted', 1);
  return {
    width: w,
    height: h,
    objects: art.objects,
    ground: art.ground,
    gaps: [],
    stats: {
      strokes: 0,
      shapes: art.objects.length,
      specksRemoved: art.specks,
      threshold: 0,
      medianWidth: 0,
      endpoints: 0,
      junctions: 0,
      prunedSpurs: 0,
      printedLines: 0,
      inks: art.colors.map((c) => ({ color: c.color, strokes: c.shapes, skipped: c.skipped })),
      flooded: 0,
      blobs: 0,
    },
  };
}

function extractLinesOnPaper(scan: Raster, p: ExtractParams, progress: ProgressFn): Extraction {
  const { width: w, height: h } = scan;
  const unit = pixelUnit(w, h);
  progress('Separating ink from paper', 0.05);
  const channels = inkChannels(scan);
  let ink = inkStrength(channels);
  let off = p.pageOnly ? findSurroundings(ink, unit) : null;
  if (off) {
    for (const c of channels.planes) for (let i = 0; i < c.length; i++) if (off[i]) c[i] = 0;
    ink = inkStrength(channels);
  }
  let printed: PrintedLines | null = null;
  let touched: Uint8Array | null = null;
  let rules: RuleMap | null = null;
  if (p.printed !== 'keep') {
    progress('Looking for printed lines', 0.12);
    printed = findPrintedLines(ink, channels, unit, p.printed === 'auto');
    if (printed) {
      if (p.pageOnly) {
        off ??= new Uint8Array(w * h);
        beyondRules(ink, printed, unit, off);
      }
      rules = mapRules(ink, printed, unit);
      // Its colour spreads a little further than the line itself.
      touched = dilate(removePrintedLines(channels, printed, unit), w, h, Math.max(2, Math.round(3 * unit)));
      if (off) for (const c of channels.planes) for (let i = 0; i < c.length; i++) if (off[i]) c[i] = 0;
      ink = inkStrength(channels);
    }
  }
  // Enough to even out the grain, never so much that the eyes of small letters close.
  const fine = penWidth(ink),
    soft = gaussianBlur(ink, Math.min(6, lerp(0, 2.6, p.blend / 100) * Math.max(0.6, unit), fine * 0.4));
  progress('Finding lines', 0.25);
  const evidence = lineEvidence(soft, unit);
  const t = chooseThresholds(soft, evidence, p);
  const { low, high } = t;
  const mask = hysteresis(soft, evidence.data, t, p.blend < 60 ? Math.max(2, Math.round(2.2 * unit)) : 0, Math.max(2, Math.round(3.2 * unit)));
  if (p.blend > 60) closeGaps(mask, w, h, lerp(0.5, 3, (p.blend - 60) / 40) * unit);
  if (off?.includes(1)) clearRim(mask, off, w, h, Math.round(8 * unit));
  progress('Removing specks', 0.3);
  const minArea = Math.round(lerp(2, 130, Math.pow(p.specks / 100, 2)) * unit * unit) + 2;
  const minLength = lerp(2, 60, Math.pow(p.minLength / 100, 1.5)) * unit,
    company: Company = { unit, short: minLength * 1.4, marks: [] },
    specksRemoved = removeSpecks(mask, soft, minArea, Math.min(high, low * 1.5), p.strategy === 'outline' ? undefined : company);
  fillPinholes(mask, w, h, Math.round((3 + (p.blend / 100) * 22) * unit * unit), soft);

  const stats: ExtractStats = {
    strokes: 0,
    shapes: 0,
    specksRemoved,
    threshold: Math.round(high),
    medianWidth: 0,
    endpoints: 0,
    junctions: 0,
    prunedSpurs: 0,
    printedLines: printed?.lines.length ?? 0,
    inks: [],
    flooded: 0,
    blobs: 0,
  };
  const inked = mask.reduce((n, v) => n + v, 0) / Math.max(1, off ? off.reduce((n, v) => n + (v ? 0 : 1), 0) : w * h);
  if (inked > TOO_MUCH && !p.dense) return { width: w, height: h, objects: [], gaps: [], stats: { ...stats, flooded: Math.round(inked * 100) } };
  let objects: VectorObject[] = [];
  let gaps: GapCandidate[] = [];

  const glow = gather(channels, mask, unit);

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
    const traced = traceSkeleton(skeleton, dt, ink, { spur: lerp(0.2, 2.2, p.spurs / 100), joinCrossings: p.joinCrossings, minLength: minLength * 0.4 });
    let widest = 0;
    for (const r of traced.paths) for (let i = 2; i < r.points.length; i += 3) widest = Math.max(widest, r.points[i]!);
    if (widest > BLOB * Math.max(w, h) && !p.dense)
      return { width: w, height: h, objects: [], gaps: [], stats: { ...stats, flooded: Math.round(inked * 100), blobs: 1 } };
    Object.assign(stats, traced.stats);
    const dots = company.marks.map((m): RawPath => {
      const l = Math.max(0.2, (m.length - m.width) / 2);
      return { closed: false, points: [m.x - m.dx * l, m.y - m.dy * l, m.width, m.x + m.dx * l, m.y + m.dy * l, m.width] };
    });
    // A short mark stays when it is as dark as the drawing's own lines and stands by one: the dot of an i, not a crumb.
    const span = (r: RawPath) => {
      let l = r.points[2]!;
      for (let i = 3; i < r.points.length; i += 3) l += Math.hypot(r.points[i]! - r.points[i - 3]!, r.points[i + 1]! - r.points[i - 2]!);
      return l;
    };
    const long = traced.paths.filter((r) => span(r) >= minLength),
      cell = 14 * unit,
      spots = new Set(
        long.flatMap((r) =>
          Array.from({ length: Math.ceil(r.points.length / 9) }, (_, i) => `${Math.floor(r.points[i * 9]! / cell)} ${Math.floor(r.points[i * 9 + 1]! / cell)}`),
        ),
      ),
      beside = (r: RawPath) => {
        const x = Math.floor(r.points[0]! / cell),
          y = Math.floor(r.points[1]! / cell);
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (spots.has(`${x + i} ${y + j}`)) return true;
        return false;
      },
      pen = median(long.map((r) => lineTone(r.points, ink))),
      short = traced.paths.filter((r) => span(r) < minLength && lineTone(r.points, ink) >= pen * 0.75 && beside(r));
    const lines = [...long, ...short, ...dots]
      .filter((r) => !isBlockEdge(r, soft, channels, high))
      .filter((r) => !printed || !touched || !isPrintResidue(r, touched, soft, channels, printed, unit, high))
      .filter((r) => !rules || !isRulePiece(r, rules, unit))
      .flatMap((r) => splitByPen(r, glow, unit))
      .map((r) => ({ ...r, id: createId('s'), points: r.points.map(round2) }));
    progress('Building editable strokes', 0.8);
    const tones = p.keepTone ? lines.map((l) => lineTone(l.points, ink)) : [];
    const darkest = Math.max(1, [...tones].sort((a, b) => a - b)[Math.floor(tones.length * 0.85)] ?? 1);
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
          opacity: p.keepTone ? round2(clamp(tones[i]! / darkest, 0.3, 1)) : 1,
        }),
      );
    });
    progress('Checking gaps', 0.95);
    // The breaks in a dotted or dashed line are meant to be there.
    const dashed = new Set(
      company.row
        ? lines
            .filter((r) => {
              const i = Math.floor(r.points.length / 6) * 3;
              return isNear(company.row!, w, h, r.points[i]!, r.points[i + 1]!);
            })
            .map((r) => r.id)
        : [],
    );
    gaps = findGaps(lines, ink, 60 * unit).filter((g) => !dashed.has(g.a) || !dashed.has(g.b));
    const widths = lines.map((l) => median(l.points.filter((_, i) => i % 3 === 2)));
    stats.medianWidth = round2(median(widths));
  }
  progress('Telling the pens apart', 0.97);
  objects = colorByInk(objects, glow, p, stats);
  if (stats.inks.some((k) => k.skipped)) {
    const kept = new Set(objects.map((o) => o.id));
    gaps = gaps.filter((g) => kept.has(g.a) && kept.has(g.b));
  }
  stats.strokes = objects.filter((o) => o.kind === 'stroke').length;
  stats.shapes = objects.length - stats.strokes;
  progress('Lines extracted', 1);
  return { width: w, height: h, objects, gaps, stats };
}

/** Runs strokes drawn over each other together: closes every furrow narrower than twice `r`. */
function closeGaps(mask: Uint8Array, w: number, h: number, r: number): void {
  const away = distanceTransform(
    Uint8Array.from(mask, (v) => 1 - v),
    w,
    h,
    false,
  );
  const wide = Uint8Array.from(mask, (v, i) => (v || away[i]! <= r ? 1 : 0)),
    deep = distanceTransform(wide, w, h, false);
  for (let i = 0; i < mask.length; i++) if (deep[i]! > r) mask[i] = 1;
}

/** The usual width of the plainly visible lines, in pixels, before anything is traced. */
function penWidth(ink: Gray): number {
  const { width: w, height: h, data: d } = ink,
    counts = new Uint32Array(256);
  for (const v of d) counts[v]!++;
  let seen = 0;
  for (let v = 24; v < 256; v++) seen += counts[v]!;
  // Lines, not paper: the darker half of everything that is ink at all.
  let clear = 24;
  for (let n = 0; clear < 255 && n < seen * 0.5; clear++) n += counts[clear]!;
  const run = (i: number, step: number, limit: number) => {
    let n = 1;
    for (let k = 1; k < 40 && d[i + k * step]! > limit; k++) n++;
    for (let k = 1; k < 40 && d[i - k * step]! > limit; k++) n++;
    return n;
  };
  const found: number[] = [];
  for (let y = 40; y < h - 40; y += 2)
    for (let x = 40 + (y % 6); x < w - 40; x += 6) {
      const i = y * w + x,
        v = d[i]!;
      if (v < clear) continue;
      found.push(Math.min(run(i, 1, v / 2), run(i, w, v / 2), run(i, w + 1, v / 2) * Math.SQRT2, run(i, w - 1, v / 2) * Math.SQRT2));
    }
  return found.length > 50 ? median(found) : Infinity;
}

/** Drops what touches the edge of the surroundings: that is the edge of the page, not a drawn line. */
function clearRim(mask: Uint8Array, off: Uint8Array, w: number, h: number, r: number): void {
  const near = dilate(off, w, h, r);
  for (let i = 0; i < mask.length; i++) if (near[i]) mask[i] = 0;
}

/**
 * JPEG stores colour in square blocks. In a dim photo their edges show up as pale, dead straight,
 * level or upright lines that only blue light can see. Nobody draws those.
 */
function isBlockEdge(r: RawPath, ink: Gray, channels: InkChannels, high: number): boolean {
  const n = r.points.length / 3,
    at = [0, 1, 2].map((): number[] => []) as [number[], number[], number[]],
    dark: number[] = [];
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = r.points[i * 3]!,
      y = r.points[i * 3 + 1]!,
      k = Math.round(y) * ink.width + Math.round(x);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
    dark.push(ink.data[k]!);
    channels.planes.forEach((q, c) => at[c]!.push(q[k]!));
  }
  if (Math.min(x1 - x0, y1 - y0) > Math.max(3, Math.max(x1 - x0, y1 - y0) * 0.04) || median(dark) > high * 0.5) return false;
  const [a, b, c] = at.map((q) => median(q)) as [number, number, number];
  return c > 1.6 * Math.max(a, b);
}

/** Bits of printing that survived: pale remains on a removed line, or its ends on a fold, in the same ink. */
function isPrintResidue(r: RawPath, touched: Uint8Array, ink: Gray, channels: InkChannels, printed: PrintedLines, unit: number, high: number): boolean {
  const n = r.points.length / 3,
    dark: number[] = [],
    planes: [number[], number[], number[]] = [[], [], []];
  let on = 0;
  for (let i = 0; i < n; i++) {
    const k = Math.round(r.points[i * 3 + 1]!) * ink.width + Math.round(r.points[i * 3]!);
    if (touched[k]) on++;
    dark.push(ink.data[k]!);
    channels.planes.forEach((q, c) => planes[c]!.push(q[k]!));
  }
  const dx = r.points[n * 3 - 3]! - r.points[0]!,
    dy = r.points[n * 3 - 2]! - r.points[1]!,
    length = Math.hypot(dx, dy);
  const upright = printed.lines.filter((l) => l.upright).length > printed.lines.length / 2;
  const along = length > 0 && Math.abs(upright ? dx : dy) < length * 0.2;
  // The whole way it goes, not only from end to end: a box ends where it began.
  let whole = 0;
  for (let i = 1; i < n; i++) whole += Math.hypot(r.points[i * 3]! - r.points[i * 3 - 3]!, r.points[i * 3 + 1]! - r.points[i * 3 - 2]!);
  // On squared paper most of the page is near a printed line, so a mark's own strength decides, and its length.
  if (on > n * 0.6) return median(dark) < high && (along || whole < 12 * unit);
  const color = planes.map((q) => median(q)) as [number, number, number];
  // A pen of the printing's own colour is as a rule much stronger than the printing.
  if (length < whole * 0.85 || Math.hypot(...color) > Math.hypot(...printed.color) * 2 + 10) return false;
  return along && length < 90 * unit && inkDistance(inkDirection(color), inkDirection(printed.color)) < 0.16;
}

/** Where printed lines ran, how strong they were, and the picture before they were taken out. */
interface RuleMap {
  ink: Gray;
  /** 1 along lines that run across the page, 2 along upright ones, 3 where they meet. */
  near: Uint8Array;
  usual: number;
}
function mapRules(ink: Gray, printed: PrintedLines, unit: number): RuleMap {
  const { width: w, height: h } = ink,
    near = new Uint8Array(w * h),
    r = Math.max(1, Math.round(2.4 * unit)),
    seen: number[] = [];
  for (const l of printed.lines)
    for (let s = 0; s < l.at.length; s++) {
      const c = Math.round(l.at[s]!);
      if (!Number.isFinite(c)) continue;
      const across = l.upright ? w : h,
        along = l.upright ? h : w;
      if (c >= 0 && c < across && s % 6 === 0)
        seen.push(ink.data[l.upright ? Math.min(h - 1, s * RULE_STEP) * w + c : c * w + Math.min(w - 1, s * RULE_STEP)]!);
      for (let k = Math.max(0, c - r); k <= Math.min(across - 1, c + r); k++)
        for (let a = s * RULE_STEP; a < Math.min(along, (s + 1) * RULE_STEP); a++) near[l.upright ? a * w + k : k * w + a]! |= l.upright ? 2 : 1;
    }
  return { ink, near, usual: median(seen) };
}
/** A straight bit of line that lies on a printed one and was no stronger than printing is. */
function isRulePiece(r: RawPath, { ink, near, usual }: RuleMap, unit: number): boolean {
  const n = r.points.length / 3,
    dx = Math.abs(r.points[n * 3 - 3]! - r.points[0]!),
    dy = Math.abs(r.points[n * 3 - 2]! - r.points[1]!),
    flag = dx > dy * 5 ? 1 : dy > dx * 5 ? 2 : 0;
  if (!flag || Math.max(dx, dy) < 4 * unit) return false;
  let on = 0;
  const dark: number[] = [];
  for (let i = 0; i < n; i++) {
    const k = clamp(Math.round(r.points[i * 3 + 1]!), 0, ink.height - 1) * ink.width + clamp(Math.round(r.points[i * 3]!), 0, ink.width - 1);
    if (near[k]! & flag) on++;
    dark.push(ink.data[k]!);
  }
  return on > n * 0.75 && median(dark) < usual * 1.6 + 6;
}

/** Typical darkness along a traced line. */
/** Is any pixel around a spot set? */
function isNear(mask: Uint8Array, w: number, h: number, x: number, y: number): boolean {
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const px = Math.floor(x) + i,
        py = Math.floor(y) + j;
      if (px >= 0 && py >= 0 && px < w && py < h && mask[py * w + px]) return true;
    }
  return false;
}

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
