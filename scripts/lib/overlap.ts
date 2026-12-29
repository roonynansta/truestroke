import type { SKRSContext2D } from '@napi-rs/canvas';
import { createCanvas } from '@napi-rs/canvas';
import type { Raster, VectorObject } from '@truestroke/core';
import { segmentCount } from '@truestroke/core';

/** Fills shapes the way a browser canvas does, soft edges included. */
export function paint(objects: VectorObject[], w: number, h: number, ground: string, scale: number): { raster: Raster; png: Buffer } {
  const c = createCanvas(w * scale, h * scale),
    g: SKRSContext2D = c.getContext('2d');
  g.fillStyle = ground;
  g.fillRect(0, 0, c.width, c.height);
  g.scale(scale, scale);
  for (const o of objects) {
    g.beginPath();
    for (const { nodes, closed } of o.paths.map((p) => p)) {
      const p = { nodes, closed };
      g.moveTo(nodes[0]!.x, nodes[0]!.y);
      for (let i = 0; i < segmentCount(p); i++) {
        const a = nodes[i]!,
          b = nodes[(i + 1) % nodes.length]!;
        g.bezierCurveTo(a.x + a.outX, a.y + a.outY, b.x + b.inX, b.y + b.inY, b.x, b.y);
      }
      g.closePath();
    }
    g.fillStyle = o.color;
    g.fill('evenodd');
  }
  return {
    raster: { width: c.width, height: c.height, data: new Uint8ClampedArray(g.getImageData(0, 0, c.width, c.height).data.buffer) },
    png: c.toBuffer('image/png'),
  };
}

export interface Overlap {
  /** Area both cover over area either covers, soft edges counted as part areas. 1 is a perfect match. */
  iou: number;
  /** Mean colour difference per channel over the art and its edges, 0..255. */
  color: number;
  /** Pixels clearly art in one picture and clearly ground in the other. */
  wrong: number;
}
/** How closely `made` covers the same ground as `original`. */
export function overlap(original: Raster, made: Raster, ground: string): Overlap {
  const g = [1, 3, 5].map((i) => parseInt(ground.slice(i, i + 2), 16));
  const amount = (r: Raster, p: number) => {
    // How far a pixel is from the ground, against the farthest a pixel can be.
    let d = 0;
    for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(r.data[p + k]! - g[k]!) / Math.max(g[k]!, 255 - g[k]!));
    return Math.min(1, d / 0.97);
  };
  let both = 0,
    either = 0,
    wrong = 0,
    diff = 0,
    n = 0;
  for (let p = 0; p < original.data.length; p += 4) {
    const a = amount(original, p),
      b = amount(made, p);
    both += Math.min(a, b);
    either += Math.max(a, b);
    if (Math.abs(a - b) > 0.6) wrong++;
    if (a > 0.05 || b > 0.05) {
      n += 3;
      for (let k = 0; k < 3; k++) diff += Math.abs(original.data[p + k]! - made.data[p + k]!);
    }
  }
  return { iou: +(both / Math.max(1, either)).toFixed(4), color: +(diff / Math.max(1, n)).toFixed(2), wrong };
}
