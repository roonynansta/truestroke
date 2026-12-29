import { createRaster, resizeRaster } from '@truestroke/core';
import { readPng, writePng } from './lib/png';
/** crop.ts in out x y w h scale tileWidth: same crop from each of the four tiles, stacked 2 x 2. */
const [inp, out, x, y, w, h, s, tw] = process.argv.slice(2);
const src = readPng(inp!),
  W = +w!,
  H = +h!,
  k = +s!;
const sheet = createRaster(W * 2, H * 2);
[0, 1, 2, 3].forEach((t) => {
  for (let yy = 0; yy < H; yy++) {
    const o = ((+y! + yy) * src.width + t * +tw! + +x!) * 4;
    sheet.data.set(src.data.subarray(o, o + W * 4), (((t >> 1) * H + yy) * W * 2 + (t & 1) * W) * 4);
  }
});
writePng(out!, resizeRaster(sheet, Math.round(W * 2 * k), Math.round(H * 2 * k)));
