import type { Raster } from '@truestroke/core';

/**
 * A simple look for ink that shares no code with the engine: how far each pixel is from the paper around it, in the
 * channel that shows it best. The paper is the bright end of each tile, blended between tiles.
 */
export function inkByEye(r: Raster, lightOnDark = false) {
  const { width: w, height: h, data } = r,
    T = Math.max(16, Math.round(Math.max(w, h) / 40)),
    tw = Math.ceil(w / T),
    th = Math.ceil(h / T),
    paper = new Float32Array(tw * th * 3),
    at = (p: number, k: number) => (lightOnDark ? 255 - data[p * 4 + k]! : data[p * 4 + k]!);
  for (let ty = 0; ty < th; ty++)
    for (let tx = 0; tx < tw; tx++)
      for (let k = 0; k < 3; k++) {
        const hist = new Uint32Array(256);
        let n = 0;
        for (let y = ty * T; y < Math.min(h, (ty + 1) * T); y += 2) for (let x = tx * T; x < Math.min(w, (tx + 1) * T); x += 2, n++) hist[at(y * w + x, k)]!++;
        let v = 255;
        for (let sum = 0; v > 0 && (sum += hist[v]!) < n * 0.25; v--);
        paper[(ty * tw + tx) * 3 + k] = Math.max(24, v);
      }
  const mark = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(th - 1.001, Math.max(0, y / T - 0.5)),
      y0 = Math.floor(gy),
      fy = gy - y0;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(tw - 1.001, Math.max(0, x / T - 0.5)),
        x0 = Math.floor(gx),
        fx = gx - x0;
      let most = 0;
      for (let k = 0; k < 3; k++) {
        const q = (i: number, j: number) => paper[(Math.min(th - 1, y0 + j) * tw + Math.min(tw - 1, x0 + i)) * 3 + k]!,
          p = (q(0, 0) * (1 - fx) + q(1, 0) * fx) * (1 - fy) + (q(0, 1) * (1 - fx) + q(1, 1) * fx) * fy;
        most = Math.max(most, 1 - at(y * w + x, k) / p);
      }
      mark[y * w + x] = most;
    }
  }
  const reach = Math.max(2, Math.round(Math.max(w, h) / 600));
  let clear = 0;
  for (const m of mark) if (m > 0.3) clear++;
  return {
    share: clear / mark.length,
    /** Is there anything darker than the paper beside this spot? */
    near(x: number, y: number): boolean {
      const cx = Math.round(x),
        cy = Math.round(y);
      for (let j = Math.max(0, cy - reach); j <= Math.min(h - 1, cy + reach); j++)
        for (let i = Math.max(0, cx - reach); i <= Math.min(w - 1, cx + reach); i++) if (mark[j * w + i]! > 0.08) return true;
      return false;
    },
    /** Share of the clear ink that the drawing has something on or beside. */
    covered(drawn: Raster): number | null {
      if (clear < 50) return null;
      const near = new Uint8Array(w * h);
      for (let p = 0; p < near.length; p++)
        if (Math.min(drawn.data[p * 4]!, drawn.data[p * 4 + 1]!, drawn.data[p * 4 + 2]!) < 235) {
          const x = p % w,
            y = (p / w) | 0;
          for (let j = Math.max(0, y - reach); j <= Math.min(h - 1, y + reach); j += reach)
            for (let i = Math.max(0, x - reach); i <= Math.min(w - 1, x + reach); i++) near[j * w + i] = 1;
        }
      let hit = 0;
      for (let p = 0; p < near.length; p++) if (mark[p]! > 0.3 && near[p]) hit++;
      return hit / clear;
    },
  };
}
