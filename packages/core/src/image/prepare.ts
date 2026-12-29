import type { Point, ProgressFn, Quad, Raster } from '../types';
import { noProgress } from '../types';
import { clamp, lerp } from '../math';
import { estimateBackground, forEachBackground } from './background';
import { plane } from './ink';
import { negative } from '../extract/artwork';
import { guidedFilter, despeckle, percentile, rotateQuarter } from './ops';
import { fullQuad, quadOutputSize, warpQuad } from './perspective';

/** Geometry of the scan: which part of the photo is the page, and which way up it goes. */
export interface ScanGeometry {
  /** Page corners in photo pixels, clockwise from top-left. Null keeps the whole photo. */
  quad: Quad | null;
  /** Quarter turns clockwise. */
  turns: number;
  /** Fine rotation in degrees, -15..15. */
  straighten: number;
}

/** Tone controls. Every value is a slider position; nothing here touches the photo itself. */
export interface ToneParams {
  /** -100..100 */ brightness: number;
  /** -100..100 */ contrast: number;
  /** -100..100, two stops either way */ exposure: number;
  /** 0..100: how firmly near-white paper is pushed to white. */ background: number;
  /** 0..100: how much uneven light is divided out. */ shadows: number;
  /** 0..100 */ noise: number;
  /** 0..100: smooths paper grain between the lines. */ texture: number;
  /** 0..100: protects faint marks from the four controls above. */ detail: number;
  /** 0..100: neutralises yellow or blue paper. */ whiteBalance: number;
  /** 0..100: extra white-point push; 0 is off. */ threshold: number;
  /** The art is lighter than what it is drawn on: chalk on a board, white pencil on black paper. */
  invert: boolean;
  grayscale: boolean;
}

export const DEFAULT_GEOMETRY: ScanGeometry = { quad: null, turns: 0, straighten: 0 };

export const DEFAULT_TONE: ToneParams = {
  brightness: 0,
  contrast: 0,
  exposure: 0,
  background: 55,
  shadows: 95,
  noise: 10,
  texture: 10,
  detail: 60,
  whiteBalance: 70,
  threshold: 0,
  invert: false,
  grayscale: false,
};

/** Everything off: the prepared scan equals the straightened photo. */
export const NEUTRAL_TONE: ToneParams = {
  brightness: 0,
  contrast: 0,
  exposure: 0,
  background: 0,
  shadows: 0,
  noise: 0,
  texture: 0,
  detail: 0,
  whiteBalance: 0,
  threshold: 0,
  invert: false,
  grayscale: false,
};

export function effectiveQuad(geo: ScanGeometry, width: number, height: number): Quad {
  const quad = geo.quad ?? fullQuad(width, height);
  if (!geo.straighten) return quad;
  const a = (-geo.straighten * Math.PI) / 180;
  const cx = quad.reduce((s, p) => s + p.x, 0) / 4;
  const cy = quad.reduce((s, p) => s + p.y, 0) / 4;
  const turn = (p: Point): Point => ({
    x: cx + (p.x - cx) * Math.cos(a) - (p.y - cy) * Math.sin(a),
    y: cy + (p.x - cx) * Math.sin(a) + (p.y - cy) * Math.cos(a),
  });
  return quad.map(turn) as Quad;
}

/** Applies crop, perspective and rotation only. Colours are untouched. */
export function straightenScan(photo: Raster, geo: ScanGeometry, maxSide: number): Raster {
  const untouched = !geo.quad && !geo.straighten && Math.max(photo.width, photo.height) <= maxSide;
  if (untouched) return rotateQuarter(photo, geo.turns);
  const quad = effectiveQuad(geo, photo.width, photo.height);
  const size = quadOutputSize(quad, maxSide);
  return rotateQuarter(warpQuad(photo, quad, size.width, size.height), geo.turns);
}

/**
 * Lighting, paper and noise correction on an already straightened page.
 *
 * Red, green and blue are each compared with the paper's own red, green and blue, so coloured light,
 * yellow paper and shadows go, and coloured ink keeps its full contrast.
 */
export function correctTone(page: Raster, p: ToneParams, progress: ProgressFn = noProgress): Raster {
  // A dark board is bright paper in the negative, so everything below works on that and turns back at the end.
  if (p.invert) return negative(correctTone(negative(page), { ...p, invert: false, brightness: -p.brightness, exposure: -p.exposure }, progress));
  const { width: w, height: h } = page;
  const n = w * h;
  const shadow = p.shadows / 100,
    protect = p.detail / 100,
    even = Math.max(shadow, p.background / 100);
  progress('Measuring the paper', 0.1);
  const views = [0, 1, 2].map((k) => {
    const g = plane(page, k);
    return { g, bg: estimateBackground(g) };
  });
  const brightest = Math.max(1, ...views.map((v) => v.bg.paper));
  const planes = views.map(({ g, bg }, k) => {
    const gray = p.noise > 0 ? despeckle(g) : g;
    let tone: Float32Array = new Float32Array(n);
    // With both paper controls at zero the photo's own white level is kept.
    const level =
      lerp(bg.paper, 250 * lerp(bg.paper / brightest, 1, p.whiteBalance / 100), even) *
      (even ? 1 : lerp(1, brightest / Math.max(1, bg.paper), p.whiteBalance / 100));
    forEachBackground(bg, w, h, (i, b) => {
      // With both paper controls off the picture passes through, however dark it is.
      const light = even ? Math.max(24, lerp(bg.paper, b, shadow)) : bg.paper || 1;
      tone[i] = Math.min(255, (gray.data[i]! / light) * level);
    });
    progress('Evening out the light', 0.2 + k * 0.2);
    // Noise is as fine as a pixel, paper texture a little coarser. One pass takes care of both.
    const fine = (p.noise / 100) * lerp(26, 10, protect),
      coarse = (p.texture / 100) * lerp(30, 9, protect);
    if (fine || coarse) tone = guidedFilter(tone, w, h, coarse ? Math.max(3, Math.round(Math.max(w, h) / 500)) : 2, fine * fine + coarse * coarse);
    return tone;
  });
  progress('Cleaning the paper', 0.8);

  // The white point sits just under the paper's own spread, so it adapts to the photo.
  const [r, g, b] = planes as [Float32Array, Float32Array, Float32Array];
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i += 3) hist[(r[i]! * 77 + g[i]! * 150 + b[i]! * 29) >> 8]!++;
  const mid = percentile(hist, 0.5);
  const spread = Math.max(2, mid - percentile(hist, 0.16));
  const push = p.background / 100;
  let white = 255;
  if (push > 0) white = lerp(255, mid - spread * lerp(2.4, 0.2, protect) - lerp(24, 0, Math.min(1, protect * 1.5)), push);
  white = clamp(white - p.threshold * 1.5, 40, 255);
  const gain = Math.pow(2, p.exposure / 50) * (255 / white);
  const c = p.contrast >= 0 ? 1 + p.contrast / 50 : 1 + p.contrast / 110;
  const curve = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    const t = (v * gain - 128) * c + 128 + p.brightness;
    curve[v] = clamp(t, 0, 255);
  }

  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const x = curve[r[i]! | 0]!,
      y = curve[g[i]! | 0]!,
      z = curve[b[i]! | 0]!;
    if (p.grayscale) out[o] = out[o + 1] = out[o + 2] = (x * 77 + y * 150 + z * 29) / 256;
    else {
      out[o] = x;
      out[o + 1] = y;
      out[o + 2] = z;
    }
    out[o + 3] = 255;
  }
  progress('Scan ready', 1);
  return { width: w, height: h, data: out };
}
