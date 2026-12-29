/** Makes a clean test picture look like a photo from a phone: soft, noisy, warm, unevenly lit and JPEG-compressed. */
import { createCanvas, ImageData, loadImage } from '@napi-rs/canvas';
import type { Raster } from '@truestroke/core';
import { rng } from './draw';

export interface PhoneLook {
  /** Sensor noise left after the phone's own cleaning, in grey levels. */
  noise: number;
  /** Overall brightness: indoor photos of paper come out grey, not white. */
  exposure: number;
  /** How much darker the far corner is, 0..1. */
  falloff: number;
  quality: number;
}
export const DAYLIGHT: PhoneLook = { noise: 2, exposure: 0.92, falloff: 0.15, quality: 88 };
export const INDOORS: PhoneLook = { noise: 5, exposure: 0.72, falloff: 0.45, quality: 80 };

export async function phonePhoto(src: Raster, look: PhoneLook, seed = 3): Promise<Raster> {
  const { width: w, height: h } = src,
    rand = rng(seed),
    n = w * h;
  const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(2 * Math.PI * rand());
  const out = new Float32Array(n * 3);
  const warm = [1.03, 1, 0.9];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      // A hand and phone shade one side of the page.
      const l = look.exposure * (1 - look.falloff * Math.min(1, Math.max(0, (x / w) * 0.7 + (y / h) * 0.6 - 0.15)));
      const shared = gauss() * look.noise;
      for (let k = 0; k < 3; k++) {
        let v = 0;
        for (const [dx, dy, q] of [
          [0, 0, 4],
          [1, 0, 2],
          [-1, 0, 2],
          [0, 1, 2],
          [0, -1, 2],
          [1, 1, 1],
          [1, -1, 1],
          [-1, 1, 1],
          [-1, -1, 1],
        ] as const) {
          const xx = Math.min(w - 1, Math.max(0, x + dx)),
            yy = Math.min(h - 1, Math.max(0, y + dy));
          v += src.data[(yy * w + xx) * 4 + k]! * q;
        }
        // Red and blue sensors are noisier than green.
        out[i * 3 + k] = (v / 16) * l * warm[k]! + shared * 0.8 + gauss() * look.noise * [0.9, 0.6, 1.2][k]!;
      }
    }
  const c = createCanvas(w, h),
    g = c.getContext('2d');
  const px = new Uint8ClampedArray(n * 4).fill(255);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) px[i * 4 + k] = out[i * 3 + k]!;
  g.putImageData(new ImageData(px, w, h), 0, 0);
  g.drawImage(await loadImage(c.toBuffer('image/jpeg', look.quality)), 0, 0);
  return { width: w, height: h, data: new Uint8ClampedArray(g.getImageData(0, 0, w, h).data.buffer) };
}
