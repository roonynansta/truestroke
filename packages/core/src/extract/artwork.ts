import type { ProgressFn, Quad, Raster } from '../types';
import { noProgress } from '../types';
import { clamp, createId, median, round2 } from '../math';
import type { Rgb } from '../image/ink';
import { fromHex, toHex } from '../image/ink';
import { boxBlur, fitRaster, gaussianBlur, toGray } from '../image/ops';
import { findCorners } from '../stroke/corners';
import { resample } from '../stroke/polyline';
import type { RefineParams } from '../stroke/refine';
import { pixelUnit, refineDefaultsFor, refineLine } from '../stroke/refine';
import type { Group, VectorObject } from '../vector/object';
import { createObject } from '../vector/object';
import { groupLoops, loopArea, traceContours } from './contours';
import { components, distanceTransform } from './mask';
import { edgeColor, findNecks, findParts } from './parts';
import { borderColor, simpleArtwork } from './simple';
import type { RawPath } from './trace';

/** What kind of picture this is, judged before anything is traced. */
export interface ArtLook {
  /** Colour of what the art sits on. */
  ground: string;
  /** The art is lighter than its ground: chalk on a board, a white logo on black. */
  lightOnDark: boolean;
  /** One even ground and a few even colours. No photo of paper looks like that. */
  flat: boolean;
  /** Most of the art is wide areas and not lines. */
  solid: boolean;
  /** Wide, strongly coloured and shaded art on an even ground: a logo with shine and shadows. */
  glossy: boolean;
  /** One shape in the tones of one colour, so that an outline and one colour inside say it all. */
  simple: boolean;
}

const near = (a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number): number =>
  Math.hypot(a[i]! - b[j]!, a[i + 1]! - b[j + 1]!, a[i + 2]! - b[j + 2]!);
const light = (c: Rgb): number => (c[0] * 77 + c[1] * 150 + c[2] * 29) / 256;

/** Two colours closer than this are one colour with noise. */
const ONE = 34;

interface Patch {
  color: Rgb;
  /** Even pixels of this colour, as a share of all pixels looked at. */
  share: number;
  /** Even pixels of this colour that are also even two pixels further out. */
  deep: number;
}

/** The even colours of a picture, largest first. Soft edges between two of them are left out. */
export function findPalette(src: Raster, limit = 14): Patch[] {
  const { width: w, height: h, data } = src;
  const step = Math.max(1, Math.floor(Math.max(w, h) / 1600));
  const bins = new Map<number, { n: number; deep: number; sum: Rgb }>();
  let looked = 0;
  for (let y = 2; y < h - 2; y += step)
    for (let x = 2; x < w - 2; x += step) {
      const p = (y * w + x) * 4;
      looked++;
      if (near(data, p, data, p - 4) > 14 || near(data, p, data, p + 4) > 14 || near(data, p, data, p - w * 4) > 14 || near(data, p, data, p + w * 4) > 14)
        continue;
      const deep =
        near(data, p, data, p - 8) < 18 && near(data, p, data, p + 8) < 18 && near(data, p, data, p - w * 8) < 18 && near(data, p, data, p + w * 8) < 18;
      const key = ((data[p]! >> 3) << 10) | ((data[p + 1]! >> 3) << 5) | (data[p + 2]! >> 3);
      let b = bins.get(key);
      if (!b) bins.set(key, (b = { n: 0, deep: 0, sum: [0, 0, 0] }));
      b.n++;
      if (deep) b.deep++;
      for (let k = 0; k < 3; k++) b.sum[k]! += data[p + k]!;
    }
  const cells = [...bins.values()].map((b) => ({ ...b, at: b.sum.map((v) => v / b.n) as Rgb })).sort((a, b) => b.n - a.n);
  let centres: Rgb[] = [];
  for (const c of cells) if (centres.length < 40 && centres.every((q) => near(q, 0, c.at, 0) > ONE)) centres.push(c.at);
  let groups: { n: number; deep: number; sum: Rgb }[] = [];
  for (let round = 0; round < 3; round++) {
    groups = centres.map(() => ({ n: 0, deep: 0, sum: [0, 0, 0] }));
    for (const c of cells) {
      let best = -1,
        d = ONE * 1.4;
      centres.forEach((q, i) => {
        const e = near(q, 0, c.at, 0);
        if (e < d) [best, d] = [i, e];
      });
      if (best < 0) continue;
      const g = groups[best]!;
      g.n += c.n;
      g.deep += c.deep;
      for (let k = 0; k < 3; k++) g.sum[k]! += c.sum[k]!;
    }
    groups = groups.filter((g) => g.n);
    centres = groups.map((g) => g.sum.map((v) => v / g.n) as Rgb);
  }
  const few = 24 / (step * step);
  const all = groups
    .map((g, i) => ({ color: centres[i]!, n: g.n, deep: g.deep }))
    .filter((g) => g.n > few && g.n > looked * 0.0002)
    .sort((a, b) => b.n - a.n);
  const kept: typeof all = [];
  for (const g of all) {
    if (kept.length >= limit) break;
    // Neighbouring shades of one even area, or the blur between two areas, are not colours of their own.
    if (kept.some((q) => near(q.color, 0, g.color, 0) < ONE)) continue;
    if (g.deep < Math.max(few * 1.5, g.n * 0.25) && kept.some((a) => kept.some((b) => a !== b && between(g.color, a.color, b.color).off < 22))) continue;
    kept.push(g);
  }
  return kept.map((g) => ({ color: settle(g.color), share: g.n / looked, deep: g.deep / looked }));
}

/** White that is nearly white and black that is nearly black were meant to be white and black. */
const settle = (c: Rgb): Rgb => (Math.min(...c) > 246 ? [255, 255, 255] : Math.max(...c) < 7 ? [0, 0, 0] : c);

/** Where `p` lies on the way from `a` to `b` (0..1), and how far off that line it is. */
function between(p: Rgb, a: Rgb, b: Rgb): { t: number; off: number } {
  const x = b[0] - a[0],
    y = b[1] - a[1],
    z = b[2] - a[2],
    t = clamp(((p[0] - a[0]) * x + (p[1] - a[1]) * y + (p[2] - a[2]) * z) / Math.max(1, x * x + y * y + z * z), 0, 1);
  return { t, off: Math.hypot(p[0] - a[0] - x * t, p[1] - a[1] - y * t, p[2] - a[2] - z * t) };
}

/** The colour of the palette that fills most of the picture's border. */
function groundOf(src: Raster, palette: Patch[]): { index: number; share: number } {
  const { width: w, height: h, data } = src,
    votes = palette.map(() => 0),
    m = Math.max(2, Math.round(Math.min(w, h) * 0.012));
  let seen = 0;
  const look = (x: number, y: number) => {
    seen++;
    let best = -1,
      d = ONE * 1.4;
    palette.forEach((q, i) => {
      const e = near(q.color, 0, data, (y * w + x) * 4);
      if (e < d) [best, d] = [i, e];
    });
    if (best >= 0) votes[best]!++;
  };
  const sx = Math.max(1, Math.floor(w / 400)),
    sy = Math.max(1, Math.floor(h / 400));
  for (let x = 0; x < w; x += sx) for (const y of [m, h - 1 - m]) look(x, y);
  for (let y = 0; y < h; y += sy) for (const x of [m, w - 1 - m]) look(x, y);
  let index = 0;
  votes.forEach((v, i) => {
    if (v > votes[index]!) index = i;
  });
  return { index, share: (votes[index] ?? 0) / Math.max(1, seen) };
}

/** How even one colour is across the picture: light on real paper always changes from side to side. */
function drift(src: Raster, color: Rgb): { slope: number; grain: number } {
  const { width: w, height: h, data } = src,
    N = 8,
    sums = Array.from({ length: N * N }, () => ({ n: 0, s: [0, 0, 0] as Rgb, q: 0 })),
    step = Math.max(1, Math.floor(Math.max(w, h) / 700));
  for (let y = 0; y < h; y += step)
    for (let x = 0; x < w; x += step) {
      const p = (y * w + x) * 4;
      if (near(color, 0, data, p) > ONE) continue;
      const b = sums[Math.floor((y * N) / h) * N + Math.floor((x * N) / w)]!;
      b.n++;
      for (let k = 0; k < 3; k++) b.s[k]! += data[p + k]!;
      const v = light([data[p]!, data[p + 1]!, data[p + 2]!]);
      b.q += v * v;
    }
  const full = sums.filter((b) => b.n > 60);
  if (full.length < 4) return { slope: Infinity, grain: Infinity };
  let worst = 0;
  for (let k = 0; k < 3; k++) {
    const v = full.map((b) => b.s[k]! / b.n);
    worst = Math.max(worst, Math.max(...v) - Math.min(...v));
  }
  const grain = median(full.map((b) => Math.sqrt(Math.max(0, b.q / b.n - light(b.s.map((v) => v / b.n) as Rgb) ** 2))));
  return { slope: worst, grain };
}

/** Share of the outermost band of a picture that keeps to one colour, in the evenest row of pixels around it. */
function evenRim(src: Raster, ground: Rgb, within: number): number {
  const { width: w, height: h, data } = src;
  // A thin frame may run along the edge of a picture that was cut out of a screen.
  let even = 0;
  for (let m = 0; m < Math.max(3, Math.max(w, h) * 0.03); m++) {
    let n = 0,
      like = 0;
    for (let y = m; y < h - m; y++)
      for (let x = m; x < w - m; x += y === m || y === h - 1 - m ? 1 : Math.max(1, w - 1 - 2 * m)) {
        n++;
        if (near(ground, 0, data, (y * w + x) * 4) < within) like++;
      }
    even = Math.max(even, like / Math.max(1, n));
  }
  return even;
}

/**
 * Recognises finished artwork with shading, such as a title with glossy letters: wide, smoothly coloured areas on a
 * ground of one exact colour. Photos have grain everywhere, and lines on paper are never wide.
 */
function finishedArt(photo: Raster, ground: Rgb, cutOut: boolean): boolean {
  const src = fitRaster(photo, 1000),
    { width: w, height: h, data } = src;
  let art = 0,
    smooth = 0,
    strong = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = (y * w + x) * 4;
      if (near(ground, 0, data, p) <= ONE) continue;
      art++;
      if (near(data, p - 4, data, p + 4) < 24 && near(data, p - w * 4, data, p + w * 4) < 24) smooth++;
      if (Math.max(data[p]!, data[p + 1]!, data[p + 2]!) - Math.min(data[p]!, data[p + 1]!, data[p + 2]!) > 60) strong++;
    }
  if (art < w * h * 0.004 || smooth < art * 0.4) return false;
  // Black ink on clean white paper can be as even and as wide. Without any colour it is taken for a drawing.
  if (!cutOut && light(ground) > 170 && strong < art * 0.03) return false;
  const certain = cutOut || evenRim(src, ground, 4) > 0.97 || (strong > art * 0.1 && evenRim(src, ground, 10) > 0.9);
  return certain && solidShare(photo, ground) > 0.5;
}

/**
 * Looks at a picture as it was imported. `page` limits the look to the sheet that was found, if any; `cutOut` says that
 * it was see-through around the art, which no photo or scan is.
 */
export function lookAtArt(photo: Raster, page: Quad | null = null, cutOut = false): ArtLook {
  let seen: ReturnType<typeof sideOfLight> | null = null;
  const side = () => (seen ??= sideOfLight(photo, page));
  if (!page) {
    const palette = findPalette(photo),
      { index, share } = palette.length ? groundOf(photo, palette) : { index: 0, share: 0 },
      ground = palette[index],
      covered = palette.reduce((s, p) => s + p.share, 0);
    if (ground && share > 0.6) {
      const level = light(ground.color),
        lightOnDark = level < 170 && toneOfRest(photo, ground.color) > level,
        { slope, grain } = drift(photo, ground.color);
      // Scanned paper keeps some grain however evenly it is lit.
      const flat = palette.length <= 12 && covered > 0.8 && slope < 6 && grain < 0.75;
      const shiny = flat ? null : glossyArt(photo);
      if (shiny) return shiny;
      if (!flat && finishedArt(photo, ground.color, cutOut))
        return { ground: toHex(ground.color), lightOnDark, flat: false, solid: true, glossy: false, simple: false };
      // A sheet of paper on a dark table is light on dark too, but what is drawn on it is not.
      if (flat || (lightOnDark && !side().darkMarks))
        return {
          ground: toHex(ground.color),
          lightOnDark,
          flat,
          solid: flat && covered - ground.share > 0.004 && solidShare(photo, ground.color) > 0.5,
          glossy: false,
          simple: false,
        };
    } else {
      const shiny = glossyArt(photo);
      if (shiny) return shiny;
    }
  }
  const { ground, lightOnDark } = side();
  return { ground, lightOnDark, flat: false, solid: false, glossy: false, simple: false };
}

/**
 * Recognises a shaded logo: an even ground all round, and on it at least one wide area of strong colour. Photos of
 * paper fail on both counts, as light falls off across a page and pens draw thin lines.
 */
function glossyArt(photo: Raster): ArtLook | null {
  const src = fitRaster(photo, 500),
    { width: w, height: h, data } = src,
    long = Math.max(w, h),
    ground = borderColor(src);
  if (evenRim(src, ground, 12) < 0.8) return null;
  const art = new Uint8Array(w * h);
  let total = 0;
  for (let i = 0; i < art.length; i++)
    if (near(ground, 0, data, i * 4) > 50) {
      art[i] = 1;
      total++;
    }
  if (total < w * h * 0.02) return null;
  const depth = distanceTransform(art, w, h),
    deepest = depth.reduce((m, d) => Math.max(m, d), 0);
  if (deepest < long * 0.03) return null;
  let strong = 0,
    x = 0,
    y = 0;
  const hues: number[] = [];
  for (let i = 0; i < art.length; i++) {
    if (!art[i]) continue;
    const r = data[i * 4]!,
      g = data[i * 4 + 1]!,
      b = data[i * 4 + 2]!;
    if (Math.max(r, g, b) - Math.min(r, g, b) < 60) continue;
    strong++;
    const hue = Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b);
    hues.push(hue);
    x += Math.cos(hue);
    y += Math.sin(hue);
  }
  if (strong < total * 0.5) return null;
  // Simple when nearly all of it hangs together, its colours are kin and no lettering or picture lies inside.
  const main = Math.atan2(y, x),
    kin = hues.filter((v) => Math.cos(v - main) > 0.76).length / hues.length,
    parts = components(art, w, h),
    largest = parts.area.reduce((m, v) => Math.max(m, v), 0);
  let sharp = 0;
  for (let j = 1; j < h - 1; j++)
    for (let k = 1; k < w - 1; k++) {
      const i = j * w + k;
      if (depth[i]! > Math.max(4, deepest * 0.35) && Math.max(near(data, (i - 1) * 4, data, (i + 1) * 4), near(data, (i - w) * 4, data, (i + w) * 4)) > 90)
        sharp++;
    }
  const level = light(ground);
  return {
    ground: toHex(ground),
    lightOnDark: level < 170 && toneOfRest(photo, ground) > level,
    flat: false,
    solid: true,
    glossy: true,
    simple: kin > 0.9 && largest > total * 0.9 && sharp < Math.sqrt(total) * 4 && saysItAll(src),
  };
}

/** Whether an outline with one even inside describes the whole picture. Lettering and other parts leave holes in it. */
function saysItAll(src: Raster): boolean {
  const { objects } = simpleArtwork(src, () => false, noProgress);
  return objects.length === 2 && objects[0]!.paths.length === objects[1]!.paths.length;
}

/** Average brightness of everything that is not ground. */
function toneOfRest(src: Raster, ground: Rgb): number {
  let n = 0,
    s = 0;
  for (let p = 0; p < src.data.length; p += 12)
    if (near(ground, 0, src.data, p) > ONE) {
      n++;
      s += light([src.data[p]!, src.data[p + 1]!, src.data[p + 2]!]);
    }
  return n ? s / n : 0;
}

/** Share of the art that lies in areas too wide to be a drawn line. */
function solidShare(photo: Raster, ground: Rgb): number {
  const src = fitRaster(photo, 700),
    { width: w, height: h, data } = src,
    art = new Uint8Array(w * h);
  let total = 0;
  for (let i = 0; i < art.length; i++)
    if (near(ground, 0, data, i * 4) > ONE) {
      art[i] = 1;
      total++;
    }
  if (!total) return 0;
  const inside = distanceTransform(art, w, h, false),
    r = Math.max(w, h) * 0.0065,
    core = Uint8Array.from(inside, (d) => (d > r ? 0 : 1)),
    back = distanceTransform(core, w, h, false);
  let wide = 0;
  for (let i = 0; i < art.length; i++) if (art[i] && back[i]! <= r + 1) wide++;
  return wide / total;
}

/** For photos: do the fine marks stand out as lighter or as darker than what is right around them? */
function sideOfLight(photo: Raster, page: Quad | null): { ground: string; lightOnDark: boolean; darkMarks: boolean } {
  const small = fitRaster(photo, 640),
    { width: w, height: h, data } = small,
    k = w / photo.width;
  const inside = (x: number, y: number) =>
    !page ||
    page.every((a, i) => {
      const b = page[(i + 1) % 4]!;
      return (b.x - a.x) * (y / k - a.y) - (b.y - a.y) * (x / k - a.x) > 0;
    });
  const gray = Float32Array.from(toGray(small).data),
    r = Math.max(6, Math.round(Math.max(w, h) * 0.02)),
    around = boxBlur(gray, w, h, r);
  let up = 0,
    down = 0;
  const levels: number[] = [],
    tint: [number[], number[], number[]] = [[], [], []];
  for (let y = r; y < h - r; y++)
    for (let x = r; x < w - r; x++) {
      if (!inside(x, y)) continue;
      const i = y * w + x,
        d = gray[i]! - around[i]!;
      if (d > 14) up += d - 14;
      else if (d < -14) down -= d + 14;
      if ((x + y) % 5 === 0) {
        levels.push(gray[i]!);
        for (let c = 0; c < 3; c++) tint[c]!.push(data[i * 4 + c]!);
      }
    }
  const mid = levels.length ? median(levels) : 255;
  const lightOnDark = mid < 125 && up > down * 1.8 && up > levels.length * 0.5;
  return { ground: lightOnDark ? toHex(tint.map((v) => median(v)) as Rgb) : '#ffffff', lightOnDark, darkMarks: down > up * 1.3 };
}

/** White, and darker and darker greys to lay white art on. */
const BACKDROPS: Rgb[] = [
  [255, 255, 255],
  [29, 31, 33],
  [62, 66, 74],
  [112, 118, 128],
];

/**
 * See-through pictures get a backdrop that none of their colours is lost on. Returns whether the picture was clearly cut
 * out, which tells it from a photo.
 */
export function layOnBackdrop({ data }: Raster): boolean {
  let clear = 0,
    gone = 0,
    solid = 0;
  const lost = BACKDROPS.map(() => 0);
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3]! < 255) clear++;
    if (data[p + 3]! < 10) gone++;
    if (data[p + 3]! < 200) continue;
    solid++;
    for (let k = 0; k < lost.length; k++) if (near(BACKDROPS[k]!, 0, data, p) < 55) lost[k]!++;
  }
  if (!clear) return false;
  let back = lost.findIndex((v) => v < solid * 0.02);
  if (back < 0) back = lost.indexOf(Math.min(...lost));
  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3]! / 255;
    if (a === 1) continue;
    for (let k = 0; k < 3; k++) data[p + k] = data[p + k]! * a + BACKDROPS[back]![k]! * (1 - a);
    data[p + 3] = 255;
  }
  return gone > data.length * 0.005;
}

/** Turns a picture into its negative, so that light art on dark reads as ink on paper. */
export function negative(src: Raster): Raster {
  const data = new Uint8ClampedArray(src.data.length);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255 - src.data[i]!;
    data[i + 1] = 255 - src.data[i + 1]!;
    data[i + 2] = 255 - src.data[i + 2]!;
    data[i + 3] = 255;
  }
  return { width: src.width, height: src.height, data };
}
export const negativeColor = (hex: string): string => toHex(fromHex(hex).map((v) => 255 - v) as Rgb);

/** Correction suited to clean artwork: its edges are already where they belong. */
export function artworkRefineDefaults(width: number, height: number): RefineParams {
  const u = pixelUnit(width, height);
  return {
    ...refineDefaultsFor(width, height),
    strength: 12,
    detail: 85,
    corners: 100,
    straight: Math.max(0.9, 1.1 * u),
    smoothness: 25,
    simplify: 30,
    maxDisplacement: Math.max(0.6, Math.round(12 * u) / 10),
    widthConsistency: 0,
    gaps: false,
  };
}

export interface ArtworkSettings {
  /** Smallest area kept, in pixels. */
  minArea: number;
  /** Colours to leave out. */
  skip: string[];
  /** One colour for everything, or null to keep each area's own. */
  color: string | null;
}
export interface Artwork {
  objects: VectorObject[];
  ground: string;
  colors: { color: string; shapes: number; skipped: boolean }[];
  specks: number;
}

/**
 * Traces clean, flat artwork: every even area becomes a filled shape in its own colour.
 *
 * Pixels on an edge are a blend of the two colours that meet there. Working out how much of each
 * they hold puts the edge where it was drawn, to a fraction of a pixel, and thin tips keep their taper.
 */
export function traceArtwork(scan: Raster, p: ArtworkSettings, progress: ProgressFn): Artwork {
  const { width: w, height: h, data } = scan,
    unit = pixelUnit(w, h);
  progress('Finding the colours', 0.1);
  const patches = findPalette(scan);
  if (!patches.length) return { objects: [], ground: '#ffffff', colors: [], specks: 0 };
  const palette = patches.map((q) => q.color),
    ground = groundOf(scan, patches).index;
  progress('Sorting the pixels', 0.25);
  // An enlarged or soft picture has wide edges, and the middle of one may pass for a colour of its own.
  const soft = Math.max(1, edgeWidth(scan) / 1.35),
    { a, b, share } = soft > 1.25 ? unmixSoft(data, w, h, palette, soft) : unmix(data, w, h, palette);
  progress('Seeing what belongs together', 0.35);
  const rough = p.minArea * (soft > 1.25 ? soft * soft : 1),
    label = Uint8Array.from(a, (v, i) => (share[i]! > 0.5 ? b[i]! : v));
  giveBack(a, b, share, label, w, h, palette, ground, rough * 3);
  const dark = edgeColor(label, w, h, palette.length, ground);
  if (dark >= 0)
    findNecks(label, w, h, dark, ground, rough, Math.max(1, soft)).forEach((v, i) => {
      if (!v) return;
      a[i] = b[i] = label[i] = dark;
      share[i] = 0;
    });
  const parts = findParts(label, w, h, palette, ground, rough),
    { frame } = parts;
  const order = palette.map((_, i) => i).filter((i) => i !== ground),
    size = palette.map(() => 0);
  for (const i of a) size[i]!++;
  // The edge around everything lies at the bottom, then the largest areas, as if the pieces were cut from paper.
  order.sort((x, y) => (x === frame ? -1 : y === frame ? 1 : size[y]! - size[x]!));
  const rank = palette.map((_, i) => order.indexOf(i));

  const made: { object: VectorObject; part: number; layer: number }[] = [],
    field = new Uint8Array(w * h),
    tag = createId('g'),
    skipped = palette.map((c) => p.skip.some((s) => near(fromHex(s), 0, c, 0) < ONE)),
    part = (share: number): Group | undefined => {
      const q = parts.list[share];
      return q && { part: `${tag}-${share}`, ...(q.line ? { word: `${tag}-w${q.word}`, line: `${tag}-l${q.line}` } : {}) };
    };
  let specks = 0;
  /** Follows the edges of what `field` holds now. */
  const follow = (k: number, layer: number, home: (loop: number[]) => number, level = 128, hole = 0): number => {
    // What a soft picture adds to an edge is noise, so its edges are evened out as far as it is soft.
    const calm = soft > 1.25 ? gaussianBlur({ width: w, height: h, data: field }, 0.65 * soft).data : field,
      loops = traceContours(calm, w, h, level),
      groups = groupLoops(loops, rough).map((g) => g.filter((l, i) => !i || -loopArea(l) > hole));
    specks += Math.max(0, loops.length - groups.reduce((s, g) => s + g.length, 0));
    let n = 0;
    for (const g of groups) {
      const at = home(g[0]!);
      if (at < 0) continue;
      n++;
      const raw = g.map((loop): RawPath => sharpen(loop, calm, w, h, unit, soft)),
        id = createId('s'),
        group = part(at);
      made.push({
        part: at,
        layer,
        object: createObject({
          id,
          kind: 'shape',
          paths: raw.map((r) => refineLine(r, { ...artworkRefineDefaults(w, h), strength: 0, simplify: 12 }, unit).path),
          raw,
          sources: [id],
          color: p.color ?? toHex(palette[k]!),
          origin: 'scan',
          ...(group ? { group } : {}),
        }),
      });
    }
    return n;
  };
  /** The part most of a loop runs through, or -1 when none of `own` lies along it. */
  const partOf = (own: Float32Array) => (loop: number[]) => {
    const votes = new Map<number, number>();
    for (let i = 0; i < loop.length; i += 2) {
      const cx = Math.round(loop[i]!),
        cy = Math.round(loop[i + 1]!);
      for (let y = Math.max(0, cy - 1); y <= Math.min(h - 1, cy + 1); y++)
        for (let x = Math.max(0, cx - 1); x <= Math.min(w - 1, cx + 1); x++) {
          const q = y * w + x;
          if (own[q]! >= 0.5) votes.set(parts.of[q]!, (votes.get(parts.of[q]!) ?? 0) + 1);
        }
    }
    let best = -1;
    votes.forEach((v, k) => {
      if (best < 0 || v > votes.get(best)!) best = k;
    });
    return best;
  };
  const colors: Artwork['colors'] = [],
    own = new Float32Array(w * h),
    bare = (i: number) => (a[i] === ground ? 1 - share[i]! : 0) + (b[i] === ground ? share[i]! : 0);

  // A part in several colours gets a base of its main one, so that no gap shows between the others.
  const mixed = parts.list.map((q) => q.area > 0 && q.colors > 1);
  if (mixed.some(Boolean))
    for (const k of new Set(parts.list.filter((q, i) => mixed[i] && !skipped[q.main]).map((q) => q.main))) {
      let any = false;
      for (let i = 0; i < own.length; i++) {
        const q = parts.of[i]!,
          on = q > 0 && mixed[q]! && parts.list[q]!.main === k;
        own[i] = on ? 1 : 0;
        any ||= on;
        const edge = on ? 1 - bare(i) - (frame < 0 || label[i] === frame ? 0 : (a[i] === frame ? 1 - share[i]! : 0) + (b[i] === frame ? share[i]! : 0)) : 0;
        field[i] = Math.round(clamp(edge, 0, 1) * 255);
      }
      // A little smaller than the part, so that it never looks out from under it.
      if (any) follow(k, -1, partOf(own), 225);
    }

  order.forEach((k, layer) => {
    progress('Following the edges', 0.4 + (0.5 * layer) / order.length);
    let any = false;
    for (let i = 0; i < own.length; i++) {
      const v = a[i] === k ? 1 - share[i]! : b[i] === k ? share[i]! : 0;
      own[i] = v;
      any ||= v >= 0.5;
    }
    if (!any) return;
    let shapes = 0;
    if (k === frame && !skipped[k]) {
      // The edge goes on under what lies on it, so nothing is missing when a letter is moved.
      for (let i = 0; i < own.length; i++) {
        const q = parts.of[i]!;
        field[i] = Math.round(255 * (q ? (parts.list[q]!.held ? 1 - bare(i) : 0) : frame === label[i] || own[i]! > 0 ? 1 - bare(i) : 0));
      }
      // Crumbs of the ground between letters are left out.
      shapes += follow(k, -2, () => 0, 128, rough * 5);
    }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let v = k === frame && !parts.of[i] ? 0 : own[i]!;
        // Reach a little way under the pieces on top, so no hairline shows between two that touch.
        const over = k === frame ? 0 : (rank[a[i]!]! > layer ? 1 - share[i]! : 0) + (share[i]! > 0 && rank[b[i]!]! > layer ? share[i]! : 0);
        if (over > 0 && (v > 0 || beside(own, w, h, x, y))) v += over;
        field[i] = Math.min(255, Math.round(v * 255));
      }
    if (skipped[k]) {
      colors.push({ color: toHex(palette[k]!), shapes: groupLoops(traceContours(field, w, h, 128), rough).length, skipped: true });
      return;
    }
    // An area made of nothing but the reach under other pieces is not a piece of its own.
    shapes += follow(k, layer, partOf(own));
    colors.push({ color: toHex(palette[k]!), shapes, skipped: false });
  });
  // Piece by piece, in reading order, so that each part lies in one place in the list of shapes.
  const place = new Map(
    parts.list
      .map((q, i) => ({ i, line: q.line || 1e6, y: q.line ? 0 : q.top, x: q.left + q.right }))
      .sort((p, q) => p.line - q.line || p.y - q.y || p.x - q.x)
      .map((q, i) => [q.i, i] as const),
  );
  const objects = made
    .sort((x, y) => (x.layer === -2 ? 0 : 1) - (y.layer === -2 ? 0 : 1) || place.get(x.part)! - place.get(y.part)! || x.layer - y.layer)
    .map((m) => m.object);
  return { objects, ground: toHex(palette[ground]!), colors, specks };
}

/** How many pixels a clear edge takes to get from one colour to the next: about 1 in a crisp picture. */
export function edgeWidth(src: Raster): number {
  const { width: w, height: h, data } = src,
    found: number[] = [],
    look = (at: number, step: number, room: number) => {
      // Follows the brightness across an edge for as long as it keeps going the same way.
      const v = (k: number) => {
        const p = (at + k * step) * 4;
        return (data[p]! * 77 + data[p + 1]! * 150 + data[p + 2]! * 29) / 256;
      };
      const d = v(1) - v(0),
        way = Math.sign(d);
      if (Math.abs(d) < 14 || (v(0) - v(-1)) * way >= d * way || (v(2) - v(1)) * way > d * way) return;
      let a = 0,
        b = 1;
      while (a > -room && (v(a) - v(a - 1)) * way > 2) a--;
      while (b < room && (v(b + 1) - v(b)) * way > 2) b++;
      const jump = Math.abs(v(b) - v(a));
      if (jump > 90) found.push(jump / Math.abs(d));
    };
  const rows = Math.max(1, Math.floor(h / 240)),
    columns = Math.max(1, Math.floor(w / 240));
  for (let y = 12; y < h - 12; y += rows) for (let x = 12; x < w - 12; x++) look(y * w + x, 1, 10);
  for (let x = 12; x < w - 12; x += columns) for (let y = 12; y < h - 12; y++) look(y * w + x, w, 10);
  // Edges that run nearly along a row look wide, so the steeper part of them counts.
  return found.length < 40 ? 1 : found.sort((p, q) => p - q)[Math.floor(found.length * 0.35)]!;
}

/**
 * White letters with a dark edge, on a white page, are not holes in the edge: what such an edge shuts in becomes a piece
 * of its own in the colour of the ground.
 */
function giveBack(
  a: Uint8Array,
  b: Uint8Array,
  share: Float32Array,
  label: Uint8Array,
  w: number,
  h: number,
  palette: Rgb[],
  ground: number,
  least: number,
): void {
  // On a dark or grey ground such places are the gaps between letters.
  if (Math.min(...palette[ground]!) < 200) return;
  const frame = edgeColor(label, w, h, palette.length, ground, false);
  if (frame < 0) return;
  const c = components(
      Uint8Array.from(label, (v) => (v === ground ? 1 : 0)),
      w,
      h,
      1,
      undefined,
      false,
    ),
    open = new Uint8Array(c.count + 1),
    n = w * h;
  for (let i = 0; i < n; i++) {
    const q = c.labels[i]!,
      x = i % w;
    if (!q) continue;
    if (!x || x === w - 1 || i < w || i >= n - w || c.area[q]! < least) open[q] = 1;
    else for (const j of [i - 1, i + 1, i - w, i + w]) if (label[j] !== ground && label[j] !== frame) open[q] = 1;
  }
  open[0] = 1;
  // One or two such places are the inside of a ring; a row of them is lettering.
  if (open.reduce((s, v) => s + (v ? 0 : 1), 0) < 4) return;
  const own = palette.push(palette[ground]!) - 1;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (a[i] !== ground && b[i] !== ground) continue;
      let q = c.labels[i]!;
      // On the slope of a soft edge the piece itself may be a few pixels away.
      for (let d = 1; !q && d < 5; d++) for (const j of [i - d, i + d, i - w * d, i + w * d]) q ||= c.labels[j] ?? 0;
      if (open[q]) continue;
      if (a[i] === ground) a[i] = own;
      if (b[i] === ground) b[i] = own;
      if (share[i]! > 0.5 ? b[i] === own : a[i] === own) label[i] = own;
    }
}

function beside(v: Float32Array, w: number, h: number, x: number, y: number): boolean {
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx,
        yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && v[yy * w + xx]! >= 0.5) return true;
    }
  return false;
}

/** For every pixel: its main colour, the colour blended into it, and that one's share. */
function unmix(data: Uint8ClampedArray, w: number, h: number, palette: Rgb[]): { a: Uint8Array; b: Uint8Array; share: Float32Array } {
  const n = w * h,
    a = new Uint8Array(n),
    b = new Uint8Array(n),
    share = new Float32Array(n),
    sure = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let best = 0,
      d = Infinity;
    for (let k = 0; k < palette.length; k++) {
      const e = near(palette[k]!, 0, data, i * 4);
      if (e < d) [best, d] = [k, e];
    }
    a[i] = b[i] = best;
    if (d < ONE) sure[i] = 1;
  }
  const first = a.slice();
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let around = 0,
        inside = sure[i]!;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx,
            yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (sure[j]) around |= 1 << first[j]!;
          if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1 && (!sure[j] || first[j] !== first[i])) inside = 0;
        }
      if (inside || !around) continue;
      const c: Rgb = [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!];
      // Next to two colours, a pixel is a blend of those two. Next to one, it is the thin end of something else.
      const strange = around & (around - 1) ? 60 : 0;
      let cost = Infinity;
      for (let p = 0; p < palette.length; p++) {
        if (!(around & (1 << p))) continue;
        for (let q = 0; q < palette.length; q++) {
          if (p === q) continue;
          const m = between(c, palette[p]!, palette[q]!),
            e = m.off + (around & (1 << q) ? 0 : strange);
          if (e < cost) {
            cost = e;
            a[i] = p;
            b[i] = q;
            share[i] = m.t;
          }
        }
      }
    }
  return { a, b, share };
}

/**
 * The same for a picture with wide edges. Every pixel on a slope is followed up and down it to the two even colours it
 * lies between, as far as its own colour really is a blend of them.
 */
function unmixSoft(data: Uint8ClampedArray, w: number, h: number, palette: Rgb[], soft: number): ReturnType<typeof unmix> {
  const n = w * h,
    a = new Uint8Array(n),
    share = new Float32Array(n),
    kin = (c: Rgb) => {
      let best = 0,
        d = Infinity;
      for (let k = 0; k < palette.length; k++) {
        const e = near(palette[k]!, 0, c, 0);
        if (e < d) [best, d] = [k, e];
      }
      return best;
    },
    at = (x: number, y: number): Rgb => {
      const p = (clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1)) * 4;
      return [data[p]!, data[p + 1]!, data[p + 2]!];
    },
    far = Math.ceil(2.2 * soft) + 1;
  for (let i = 0; i < n; i++) a[i] = kin([data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!]);
  const b = a.slice(),
    first = a.slice();
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x,
        p = i * 4;
      let gx = 0,
        gy = 0,
        most = 0;
      for (let k = 0; k < 3; k++) {
        const dx = data[p + 4 + k]! - data[p - 4 + k]!,
          dy = data[p + w * 4 + k]! - data[p - w * 4 + k]!;
        if (dx * dx + dy * dy > most) [gx, gy, most] = [dx, dy, dx * dx + dy * dy];
      }
      if (most < 18 * 18) continue;
      const l = Math.sqrt(most),
        ux = gx / l,
        uy = gy / l,
        c = at(x, y),
        // Out along the slope until the colour stops changing.
        end = (way: 1 | -1): Rgb => {
          let now = c;
          for (let d = 1; d <= far; d++) {
            const q = at(x + ux * d * way, y + uy * d * way);
            if (near(q, 0, now, 0) < 7 || near(q, 0, c, 0) < near(now, 0, c, 0)) break;
            now = q;
          }
          return now;
        },
        low = end(-1),
        high = end(1),
        m = between(c, low, high);
      if (near(low, 0, high, 0) < ONE * 1.5 || m.off > 26) continue;
      const u = kin(low),
        v = kin(high);
      if (u === v) {
        a[i] = b[i] = u;
        continue;
      }
      a[i] = u;
      b[i] = v;
      share[i] = m.t;
    }
  // What still stands alone among others is noise.
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (a[i] !== b[i] || first[i - 1] === a[i] || first[i + 1] === a[i] || first[i - w] === a[i] || first[i + w] === a[i]) continue;
      a[i] = b[i] = first[i - 1]!;
    }
  return { a, b, share };
}

/**
 * Pixels round off every corner. Where two clean sides run towards each other, the point where they
 * would meet is put back, as far as the picture still shows a trace of it.
 */
function sharpen(loop: number[], field: Uint8Array, w: number, h: number, unit: number, soft: number): RawPath {
  const flat: number[] = [];
  for (let i = 0; i < loop.length; i += 2) flat.push(loop[i]!, loop[i + 1]!, 0);
  const s = resample(flat, true, 0.75),
    n = s.n,
    reach = (Math.max(4, 5 * unit) * soft) / s.step;
  const points: number[] = [];
  for (let i = 0; i < n; i++) points.push(round2(s.x[i]!), round2(s.y[i]!), 0);
  const corners = n < reach * 5 ? [] : findCorners(s, reach, 1.15),
    skip = (2.2 * soft) / s.step,
    span = Math.max(5, 7 * unit) / s.step;
  const side = (c: number, dir: 1 | -1) => {
    // Straight line through the samples just past the rounded part.
    let mx = 0,
      my = 0,
      m = 0;
    const at: [number, number][] = [];
    for (let k = Math.ceil(skip); k <= skip + span; k++) {
      const j = (((c + dir * k) % n) + n) % n;
      at.push([s.x[j]!, s.y[j]!]);
      mx += s.x[j]!;
      my += s.y[j]!;
      m++;
    }
    mx /= m;
    my /= m;
    let xx = 0,
      xy = 0,
      yy = 0;
    for (const [x, y] of at) {
      xx += (x - mx) ** 2;
      xy += (x - mx) * (y - my);
      yy += (y - my) ** 2;
    }
    const t = 0.5 * Math.atan2(2 * xy, xx - yy);
    let dx = Math.cos(t),
      dy = Math.sin(t);
    if (dx * (at[0]![0] - at[at.length - 1]![0]) + dy * (at[0]![1] - at[at.length - 1]![1]) < 0) [dx, dy] = [-dx, -dy];
    const off = Math.sqrt(at.reduce((q, [x, y]) => q + ((x - mx) * dy - (y - my) * dx) ** 2, 0) / m);
    return { mx, my, dx, dy, off };
  };
  const trace = (x: number, y: number) => {
    let top = 0;
    for (let yy = Math.floor(y); yy <= Math.floor(y) + 1; yy++)
      for (let xx = Math.floor(x); xx <= Math.floor(x) + 1; xx++) if (xx >= 0 && yy >= 0 && xx < w && yy < h) top = Math.max(top, field[yy * w + xx]!);
    return top;
  };
  for (const c of corners) {
    const p = side(c, -1),
      q = side(c, 1),
      cross = p.dx * q.dy - p.dy * q.dx;
    if (p.off > 0.6 || q.off > 0.6 || Math.abs(cross) < 0.03) continue;
    const t = ((q.mx - p.mx) * q.dy - (q.my - p.my) * q.dx) / cross,
      x = p.mx + p.dx * t,
      y = p.my + p.dy * t,
      cx = s.x[c]!,
      cy = s.y[c]!,
      far = Math.hypot(x - cx, y - cy);
    if (t < 0 || far > 40 * unit) continue;
    // Both directions run towards the corner, so opposite ones make a needle and equal ones no corner at all.
    const half = Math.acos(clamp(p.dx * q.dx + p.dy * q.dy, -1, 1)) / 2,
      own = Math.min(1.1 / Math.max(0.05, Math.sin(half)), soft > 1.25 ? 3 * soft : Infinity);
    // What a pixel grid alone rounds off. Anything rounder was drawn round, except a tip that fades out.
    let go = Math.min(far, own);
    if (half < 0.5) while (go < Math.min(far, soft > 1.25 ? own : far) && trace(cx + ((x - cx) * go) / far, cy + ((y - cy) * go) / far) > 14) go += 0.5;
    else if (far > own) continue;
    const k = far > 0 ? Math.min(1, go / far) : 0,
      tx = cx + (x - cx) * k,
      ty = cy + (y - cy) * k,
      r = Math.floor(skip);
    // Slide the rounded part out to the point; the sides stay where they are.
    for (let d = -r; d <= r; d++) {
      const j = (((c + d) % n) + n) % n,
        from = (((c + (d < 0 ? -r - 1 : r + 1)) % n) + n) % n,
        u = 1 - Math.abs(d) / (r + 1);
      points[j * 3] = round2(s.x[from]! + (tx - s.x[from]!) * u);
      points[j * 3 + 1] = round2(s.y[from]! + (ty - s.y[from]!) * u);
    }
  }
  return { points: points.map((v, i) => (i % 3 === 2 ? v : round2(v + HALF))), closed: true };
}
/** The loops count from pixel centres, the canvas from pixel corners. */
const HALF = 0.5;
