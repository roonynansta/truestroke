import type { ProgressFn, Quad, Raster } from '../types';
import { noProgress } from '../types';
import { clamp, createId, median, round2 } from '../math';
import type { Rgb } from '../image/ink';
import { fromHex, toHex } from '../image/ink';
import { boxBlur, fitRaster, toGray } from '../image/ops';
import { findCorners } from '../stroke/corners';
import { resample } from '../stroke/polyline';
import type { RefineParams } from '../stroke/refine';
import { pixelUnit, refineDefaultsFor, refineLine } from '../stroke/refine';
import type { VectorObject } from '../vector/object';
import { createObject } from '../vector/object';
import { groupLoops, traceContours } from './contours';
import { components, distanceTransform } from './mask';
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

/** Looks at a picture as it was imported. `page` limits the look to the sheet that was found, if any. */
export function lookAtArt(photo: Raster, page: Quad | null = null): ArtLook {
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
  // A thin frame may run along the edge of a picture that was cut out of a screen.
  let even = 0;
  for (let m = 0; m < Math.max(3, long * 0.03); m++) {
    let n = 0,
      like = 0;
    for (let y = m; y < h - m; y++)
      for (let x = m; x < w - m; x += y === m || y === h - 1 - m ? 1 : Math.max(1, w - 1 - 2 * m)) {
        n++;
        if (near(ground, 0, data, (y * w + x) * 4) < 12) like++;
      }
    even = Math.max(even, like / Math.max(1, n));
  }
  if (even < 0.8) return null;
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
  const { a, b, share } = unmix(data, w, h, palette);
  const order = palette.map((_, i) => i).filter((i) => i !== ground),
    size = palette.map(() => 0);
  for (const i of a) size[i]!++;
  // The largest areas lie at the bottom, as they would if the pieces were cut from paper.
  order.sort((x, y) => size[y]! - size[x]!);
  const rank = palette.map((_, i) => order.indexOf(i));

  const objects: VectorObject[] = [],
    colors: Artwork['colors'] = [];
  let specks = 0;
  order.forEach((k, layer) => {
    progress('Following the edges', 0.4 + (0.5 * layer) / order.length);
    const color = toHex(palette[k]!),
      skipped = p.skip.some((s) => near(fromHex(s), 0, palette[k]!, 0) < ONE);
    const own = new Float32Array(w * h);
    let any = false;
    for (let i = 0; i < own.length; i++) {
      const v = a[i] === k ? 1 - share[i]! : b[i] === k ? share[i]! : 0;
      own[i] = v;
      any ||= v >= 0.5;
    }
    if (!any) return;
    const field = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let v = own[i]!;
        // Reach a little way under the pieces on top, so no hairline shows between two that touch.
        const over = (rank[a[i]!]! > layer ? 1 - share[i]! : 0) + (share[i]! > 0 && rank[b[i]!]! > layer ? share[i]! : 0);
        if (over > 0 && (v > 0 || beside(own, w, h, x, y))) v += over;
        field[i] = Math.min(255, Math.round(v * 255));
      }
    const loops = traceContours(field, w, h, 128),
      groups = groupLoops(loops, p.minArea);
    specks += Math.max(0, loops.length - groups.reduce((s, g) => s + g.length, 0));
    // An area made of nothing but the reach under other pieces is not a piece of its own.
    const real = groups.filter((g) => holdsOwn(g[0]!, own, w, h));
    colors.push({ color, shapes: real.length, skipped });
    if (skipped) return;
    for (const g of real) {
      const raw = g.map((loop): RawPath => sharpen(loop, field, w, h, unit)),
        id = createId('s');
      objects.push(
        createObject({
          id,
          kind: 'shape',
          paths: raw.map((r) => refineLine(r, { ...artworkRefineDefaults(w, h), strength: 0, simplify: 12 }, unit).path),
          raw,
          sources: [id],
          color: p.color ?? color,
          origin: 'scan',
        }),
      );
    }
  });
  return { objects, ground: toHex(palette[ground]!), colors, specks };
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

function holdsOwn(loop: number[], own: Float32Array, w: number, h: number): boolean {
  for (let i = 0; i < loop.length; i += 2) {
    const x = Math.round(loop[i]!),
      y = Math.round(loop[i + 1]!);
    if (x >= 0 && y >= 0 && x < w && y < h && (own[y * w + x]! >= 0.5 || beside(own, w, h, x, y))) return true;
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
 * Pixels round off every corner. Where two clean sides run towards each other, the point where they
 * would meet is put back, as far as the picture still shows a trace of it.
 */
function sharpen(loop: number[], field: Uint8Array, w: number, h: number, unit: number): RawPath {
  const flat: number[] = [];
  for (let i = 0; i < loop.length; i += 2) flat.push(loop[i]!, loop[i + 1]!, 0);
  const s = resample(flat, true, 0.75),
    n = s.n,
    reach = Math.max(4, 5 * unit) / s.step;
  const points: number[] = [];
  for (let i = 0; i < n; i++) points.push(round2(s.x[i]!), round2(s.y[i]!), 0);
  const corners = n < reach * 5 ? [] : findCorners(s, reach, 1.15),
    skip = 2.2 / s.step,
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
      own = 1.1 / Math.max(0.05, Math.sin(half));
    // What a pixel grid alone rounds off. Anything rounder was drawn round, except a tip that fades out.
    let go = Math.min(far, own);
    if (half < 0.5) while (go < far && trace(cx + ((x - cx) * go) / far, cy + ((y - cy) * go) / far) > 14) go += 0.5;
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
