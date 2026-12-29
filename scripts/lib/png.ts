import { readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import type { Raster } from '@truestroke/core';

export function encodePng(r: Raster): Buffer {
  const png = new PNG({ width: r.width, height: r.height });
  png.data = Buffer.from(r.data.buffer, r.data.byteOffset, r.data.byteLength);
  return PNG.sync.write(png);
}
export const writePng = (path: string, r: Raster): void => writeFileSync(path, encodePng(r));

export function readPng(path: string): Raster {
  const p = PNG.sync.read(readFileSync(path));
  return { width: p.width, height: p.height, data: new Uint8ClampedArray(p.data) };
}
