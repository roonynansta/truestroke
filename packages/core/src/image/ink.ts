import type { Gray, Raster } from '../types';
import { clamp } from '../math';
import { estimateBackground, forEachBackground } from './background';

/**
 * How much red, green and blue light the marks take away from the paper, 0..255 each.
 *
 * Judging marks by brightness alone loses coloured pens: red ink reflects red light almost as well
 * as paper does. Compared with the paper around it, channel by channel, any ink stands out.
 */
export interface InkChannels {
  width: number;
  height: number;
  planes: [Uint8Array, Uint8Array, Uint8Array];
}

export function plane(src: Raster, k: number): Gray {
  const out = new Uint8Array(src.width * src.height);
  for (let i = 0, p = k; i < out.length; i++, p += 4) out[i] = src.data[p]!;
  return { width: src.width, height: src.height, data: out };
}

export function inkChannels(scan: Raster): InkChannels {
  const { width: w, height: h } = scan;
  const planes = [0, 1, 2].map((k) => {
    const g = plane(scan, k),
      out = g.data;
    forEachBackground(estimateBackground(g), w, h, (i, b) => {
      const v = 255 - (out[i]! * 255) / Math.max(b, 20);
      out[i] = v > 0 ? v : 0;
    });
    return out;
  }) as InkChannels['planes'];
  return { width: w, height: h, planes };
}

/** Ways of looking at the three channels. Each suits one family of inks; the strongest answer counts. */
const VIEWS = [
  [77, 150, 29], // black, graphite, dark inks
  [0, 166, 90], // red, pink, orange
  [180, 76, 0], // blue, turquoise
  [150, 20, 86], // green
  [0, 56, 150], // yellow; blue light is the noisiest in a photo, so it never counts in full
] as const;

/** Strength of the marks at every pixel, whatever their colour: 0 is paper, 255 is solid black. */
export function inkStrength(ink: InkChannels): Gray {
  const [r, g, b] = ink.planes,
    out = new Uint8Array(r.length);
  for (let i = 0; i < out.length; i++) {
    const x = r[i]!,
      y = g[i]!,
      z = b[i]!;
    let best = 0;
    for (const v of VIEWS) {
      const s = v[0] * x + v[1] * y + v[2] * z;
      if (s > best) best = s;
    }
    out[i] = best >> 8;
  }
  return { width: ink.width, height: ink.height, data: out };
}

export type Rgb = [number, number, number];
export const toHex = (c: Rgb): string => `#${c.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('')}`;
export const fromHex = (s: string): Rgb => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) || 0) as Rgb;

/**
 * The part of a colour that stays the same however hard the pen was pressed: the direction in which
 * it takes light away. Two marks from one pen point the same way.
 */
export function inkDirection(taken: Rgb): Rgb {
  const a = taken.map((v) => -Math.log(1 - Math.min(0.97, v / 255))) as Rgb,
    l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
export const inkDistance = (a: Rgb, b: Rgb): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const EVEN = 1 / Math.sqrt(3);
/** 0 for black and grey; pens you would name by colour are above about 0.2. */
export const colourfulness = (dir: Rgb): number => inkDistance(dir, [EVEN, EVEN, EVEN]);
