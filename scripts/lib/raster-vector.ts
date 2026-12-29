import type { Raster, VectorObject } from '@truestroke/core';
import { createRaster, flatOf } from '@truestroke/core';

/** Plain software renderer for looking at engine output without a browser. */
export function drawObjects(
  objects: VectorObject[],
  w: number,
  h: number,
  on?: Raster,
  tint?: (o: VectorObject, i: number) => [number, number, number],
): Raster {
  const out = on ? { ...on, data: on.data.slice() } : createRaster(w, h, [255, 255, 255, 255]);
  objects.forEach((o, i) => {
    const c = tint?.(o, i) ?? [28, 27, 26];
    const cov = new Map<number, number>();
    if (o.kind === 'shape') {
      const edges = o.paths.map(flatOf);
      for (let y = 0; y < h; y++) {
        const xs: number[] = [];
        for (const f of edges)
          for (let a = f.length - 3, b = 0; b < f.length; a = b, b += 3) {
            const ay = f[a + 1]!,
              by = f[b + 1]!;
            if (ay > y !== by > y) xs.push(f[a]! + ((y - ay) * (f[b]! - f[a]!)) / (by - ay));
          }
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.ceil(xs[k]!)); x <= Math.min(w - 1, xs[k + 1]!); x++) cov.set(y * w + x, 1);
      }
    } else
      for (const p of o.paths) {
        const f = flatOf(p),
          n = f.length / 3;
        for (let s = 0; s < (p.closed ? n : Math.max(1, n - 1)); s++) {
          const a = s * 3,
            b = ((s + 1) % n) * 3;
          const l = Math.hypot(f[b]! - f[a]!, f[b + 1]! - f[a + 1]!),
            m = Math.max(1, Math.ceil(l * 1.5));
          for (let q = 0; q <= m; q++) {
            const t = q / m,
              x = f[a]! + (f[b]! - f[a]!) * t,
              y = f[a + 1]! + (f[b + 1]! - f[a + 1]!) * t,
              r = (f[a + 2]! + (f[b + 2]! - f[a + 2]!) * t) / 2;
            for (let yy = Math.max(0, Math.floor(y - r - 1)); yy <= Math.min(h - 1, y + r + 1); yy++)
              for (let xx = Math.max(0, Math.floor(x - r - 1)); xx <= Math.min(w - 1, x + r + 1); xx++) {
                const v = Math.min(1, Math.max(0, r + 0.5 - Math.hypot(xx - x, yy - y))),
                  j = yy * w + xx;
                if (v > (cov.get(j) ?? 0)) cov.set(j, v);
              }
          }
        }
      }
    for (const [j, v] of cov) for (let k = 0; k < 3; k++) out.data[j * 4 + k] = out.data[j * 4 + k]! * (1 - v * o.opacity) + c[k]! * v * o.opacity;
  });
  return out;
}
