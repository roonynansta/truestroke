import type { Gray, Point, ProgressFn, Quad, Raster } from '../types';
import { noProgress } from '../types';
import { clamp, lerp } from '../math';
import { estimateBackground, forEachBackground } from './background';
import { guidedFilter, histogram, despeckle, percentile, rotateQuarter, toGray } from './ops';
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
  noise: 20,
  texture: 20,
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

/** Lighting, paper and noise correction on an already straightened page. */
export function correctTone(page: Raster, p: ToneParams, progress: ProgressFn = noProgress): Raster {
  const { width: w, height: h } = page;
  const n = w * h;
  let gray: Gray = toGray(page);
  progress('Measuring the paper', 0.1);
  const bg = estimateBackground(gray);
  const flat = new Float32Array(n);
  const shadow = p.shadows / 100;
  // With both paper controls at zero the photo's own white level is kept.
  const target = shadow > 0 || p.background > 0 ? 250 : bg.paper;
  const level = lerp(bg.paper, target, Math.max(shadow, p.background / 100));
  if (p.noise > 0) gray = despeckle(gray);
  forEachBackground(bg, w, h, (i, b) => {
    const light = Math.max(24, lerp(bg.paper, b, shadow));
    flat[i] = Math.min(255, (gray.data[i]! / light) * level);
  });
  progress('Evening out the light', 0.4);

  const protect = p.detail / 100;
  let tone: Float32Array = flat;
  if (p.noise > 0) {
    const s = (p.noise / 100) * lerp(26, 10, protect);
    tone = guidedFilter(tone, w, h, 2, s * s);
  }
  if (p.texture > 0) {
    const s = (p.texture / 100) * lerp(30, 9, protect);
    tone = guidedFilter(tone, w, h, Math.max(3, Math.round(Math.max(w, h) / 500)), s * s);
  }
  progress('Cleaning the paper', 0.7);

  // The white point sits just under the paper's own spread, so it adapts to the photo.
  const bytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) bytes[i] = tone[i]!;
  const hist = histogram(bytes);
  const mid = percentile(hist, 0.5);
  const spread = Math.max(2, mid - percentile(hist, 0.16));
  const push = p.background / 100;
  let white = 255;
  if (push > 0) white = lerp(255, mid - spread * lerp(2.4, 0.4, protect) - lerp(26, 0, protect), push);
  white = clamp(white - p.threshold * 1.5, 40, 255);
  const gain = Math.pow(2, p.exposure / 50) * (255 / white);
  const c = p.contrast >= 0 ? 1 + p.contrast / 50 : 1 + p.contrast / 110;
  const curve = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    const t = (v * gain - 128) * c + 128 + p.brightness;
    curve[v] = clamp(p.invert ? 255 - t : t, 0, 255);
  }

  const wb = p.whiteBalance > 0 ? paperTint(page, gray, bg.paper * 0.8, p.whiteBalance / 100) : [1, 1, 1];
  const out = new Uint8ClampedArray(n * 4);
  const s = page.data;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const v = curve[bytes[i]!]!;
    if (p.grayscale || p.invert) {
      out[o] = out[o + 1] = out[o + 2] = v;
    } else {
      // Keep the hue of coloured marks by scaling chroma with the change in brightness.
      const r = s[o]! * wb[0]!,
        g = s[o + 1]! * wb[1]!,
        b = s[o + 2]! * wb[2]!;
      const l = Math.max(1, (r * 77 + g * 150 + b * 29) / 256);
      const k = clamp(v / l, 0, 4) * lerp(1, clamp((255 - v) / 40, 0, 1), p.whiteBalance / 100);
      out[o] = v + (r - l) * k;
      out[o + 1] = v + (g - l) * k;
      out[o + 2] = v + (b - l) * k;
    }
    out[o + 3] = 255;
  }
  progress('Scan ready', 1);
  return { width: w, height: h, data: out };
}

function paperTint(page: Raster, gray: Gray, above: number, amount: number): number[] {
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < gray.data.length; i += 7)
    if (gray.data[i]! > above) {
      n++;
      for (let k = 0; k < 3; k++) sum[k]! += page.data[i * 4 + k]!;
    }
  if (!n) return [1, 1, 1];
  const mean = (sum[0]! + sum[1]! + sum[2]!) / 3;
  return sum.map((v) => lerp(1, clamp(mean / Math.max(1, v), 0.5, 2), amount));
}
