/** Ruled notebook pages photographed by phone: printed lines, a margin, pale pen, shadows and something dark beside the page. */
import type { Raster } from '@truestroke/core';
import { rng } from './draw';
import type { Drawing } from './drawings';
import type { PhoneLook } from './phone';
import { phonePhoto } from './phone';
import type { Rendered } from './render';
import { renderDrawing } from './render';

export interface NotebookLook extends PhoneLook {
  /** Distance between rules in pixels; 0 is plain paper. */
  rules: number;
  upright: boolean;
  margin: boolean;
  /** Rows of a dark table or knee along the top edge. */
  dark: number;
}

export async function notebookPhoto(d: Drawing, size: number, look: NotebookLook, seed = 5): Promise<{ photo: Raster; drawing: Rendered }> {
  const drawing = renderDrawing(d, size),
    page = drawing.image,
    rand = rng(seed);
  const ink = [96, 92, 150],
    red = [205, 96, 112];
  const put = (x: number, y: number, c: number[], a: number) => {
    if (x < 0 || y < 0 || x >= size || y >= size || a <= 0) return;
    const i = (y * size + x) * 4;
    // Inks laid over each other each take their share of the light.
    for (let k = 0; k < 3; k++) page.data[i + k]! *= 1 - a * (1 - c[k]! / 250);
  };
  const line = (at: number, upright: boolean, c: number[], width: number) => {
    const lean = (rand() - 0.5) * 0.004;
    for (let a = 0; a < size; a++) {
      // Paper never lies quite flat, and a phone is never held quite square.
      const t = a / size,
        y = at + (at / size - 0.5) * 26 * (t - 0.5) + 7 * Math.sin(t * 2.4 + 0.4) + lean * a;
      for (let o = Math.floor(y - width); o <= y + width; o++) {
        const s = 0.85 * Math.min(1, Math.max(0, width / 2 + 0.5 - Math.abs(o - y)));
        if (upright) put(o, a, c, s);
        else put(a, o, c, s);
      }
    }
  };
  if (look.rules) for (let q = look.rules * 0.6; q < size; q += look.rules) line(q, look.upright, ink, 2);
  if (look.margin) line(size * 0.09, !look.upright, red, 2.4);
  for (let y = 0; y < look.dark; y++)
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      if (y < look.dark - 14 - x * 0.02) [page.data[i], page.data[i + 1], page.data[i + 2]] = [118, 66, 48];
    }
  return { photo: await phonePhoto(page, look, seed), drawing };
}
