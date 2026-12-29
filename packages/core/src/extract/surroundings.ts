import type { Gray } from '../types';
import { components } from './mask';

/**
 * Finds what lies beside the page: a dark table, a hand, a knee. These are large dark areas that run
 * off the edge of the picture, plus whatever they cut off from the page. Returns null when there are none.
 */
export function findSurroundings(ink: Gray, unit: number): Uint8Array | null {
  const { width: w, height: h, data } = ink;
  const cell = Math.max(3, Math.round(8 * unit)),
    cols = Math.ceil(w / cell),
    rows = Math.ceil(h / cell);
  const dark = new Uint8Array(cols * rows);
  for (let cy = 0; cy < rows; cy++)
    for (let cx = 0; cx < cols; cx++) {
      let sum = 0,
        n = 0;
      for (let y = cy * cell; y < Math.min(h, (cy + 1) * cell); y += 2)
        for (let x = cx * cell; x < Math.min(w, (cx + 1) * cell); x += 2) {
          sum += data[y * w + x]!;
          n++;
        }
      if (sum > n * 85) dark[cy * cols + cx] = 1;
    }
  const spread = (src: Uint8Array, r: number, want: number) => {
    const out = src.slice();
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        if (src[y * cols + x] === want) continue;
        for (let dy = -r; dy <= r && out[y * cols + x] !== want; dy++)
          for (let dx = -r; dx <= r; dx++) {
            const xx = x + dx,
              yy = y + dy;
            if (xx >= 0 && yy >= 0 && xx < cols && yy < rows && src[yy * cols + xx] === want) {
              out[y * cols + x] = want;
              break;
            }
          }
      }
    return out;
  };
  // Lines and small fills vanish when the dark cells are shrunk; a table does not.
  const core = spread(dark, 2, 0);
  const c = components(core, cols, rows);
  const edge = new Uint8Array(c.count + 1);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const l = c.labels[y * cols + x]!;
      if (l && (x < 4 || y < 4 || x > cols - 5 || y > rows - 5) && c.area[l]! > cols * rows * 0.002) edge[l] = 1;
    }
  if (!edge.includes(1)) return null;
  const seed = Uint8Array.from(core, (_, i) => (edge[c.labels[i]!] && c.labels[i] ? 1 : 0));
  let off = spread(seed, 4, 1);
  // Bright floor behind a dark knee is not the page either: keep only the largest remaining part.
  const rest = components(off, cols, rows, 0);
  let page = 0;
  for (let l = 1; l <= rest.count; l++) if (!page || rest.area[l]! > rest.area[page]!) page = l;
  if (!page || rest.area[page]! < cols * rows * 0.3) return null;
  off = Uint8Array.from(off, (v, i) => (v || rest.labels[i] !== page ? 1 : 0));
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = off[((y / cell) | 0) * cols + ((x / cell) | 0)]!;
  return out;
}
