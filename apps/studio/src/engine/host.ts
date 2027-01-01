import type { Raster, ScanGeometry, Surface } from '@truestroke/core';
import {
  correctTone,
  detectPaper,
  extractDrawing,
  findRegions,
  fitRaster,
  lightSurface,
  lookAtArt,
  makeSurface,
  patternUnit,
  refineDrawing,
  straightenScan,
} from '@truestroke/core';
import type { EncodedImage, Jobs, JobName, Reply, Request } from './protocol';

const SMALL = 1000;

async function decode(blob: Blob, maxPixels = Infinity): Promise<{ raster: Raster; fullWidth: number; fullHeight: number }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This image could not be read. It may be damaged or in a format this browser does not support.');
  }
  const k = Math.min(1, Math.sqrt(maxPixels / (bitmap.width * bitmap.height)));
  const width = Math.max(1, Math.round(bitmap.width * k)),
    height = Math.max(1, Math.round(bitmap.height * k));
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  const raster = ctx.getImageData(0, 0, width, height) as Raster;
  layOnBackdrop(raster);
  const out = { raster, fullWidth: bitmap.width, fullHeight: bitmap.height };
  bitmap.close();
  return out;
}

/** See-through pictures get a backdrop their art stands out from: white, or dark for white art. */
function layOnBackdrop({ data }: Raster): void {
  let clear = 0,
    solid = 0,
    pale = 0;
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3]! < 255) clear++;
    if (data[p + 3]! > 200) {
      solid++;
      if (Math.min(data[p]!, data[p + 1]!, data[p + 2]!) > 200) pale++;
    }
  }
  if (!clear) return;
  const back = pale > solid * 0.25 ? [29, 31, 33] : [255, 255, 255];
  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3]! / 255;
    if (a === 1) continue;
    for (let k = 0; k < 3; k++) data[p + k] = data[p + k]! * a + back[k]! * (1 - a);
    data[p + 3] = 255;
  }
}

const toImageData = (r: Raster) => new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.width, r.height);

async function encode(r: Raster, type: 'image/png' | 'image/jpeg'): Promise<EncodedImage> {
  const canvas = new OffscreenCanvas(r.width, r.height);
  canvas.getContext('2d')!.putImageData(toImageData(r), 0, 0);
  const blob = await canvas.convertToBlob({ type, quality: 0.93 });
  return { blob, bitmap: canvas.transferToImageBitmap() };
}

class MissingPhoto extends Error {}

/** The engine's job runner. Holds the open photo; `post` sends progress and results back. */
export function createEngineHost(post: (reply: Reply, transfer: Transferable[]) => void): (request: Request) => Promise<void> {
  const photos = new Map<string, { full: Raster; small: Raster; scale: number }>();
  const surfaces = new Map<string, Surface>();
  let straight: { id: string; page: Raster } | null = null;
  const photo = (key: string) => {
    const p = photos.get(key);
    if (!p) throw new MissingPhoto('photo');
    return p;
  };
  const scaled = (g: ScanGeometry, k: number): ScanGeometry => ({
    ...g,
    quad: g.quad && (g.quad.map((p) => ({ x: p.x * k, y: p.y * k })) as ScanGeometry['quad']),
  });

  type Progress = (stage: string, fraction: number) => void;
  const handlers: { [J in JobName]: (p: Jobs[J]['in'], progress: Progress) => Promise<{ result: Jobs[J]['out']; transfer?: Transferable[] }> } = {
    async open({ key, blob, maxPixels }) {
      const { raster, fullWidth, fullHeight } = await decode(blob, maxPixels);
      const small = fitRaster(raster, SMALL);
      photos.clear();
      photos.set(key, { full: raster, small, scale: small.width / raster.width });
      straight = null;
      let art = lookAtArt(raster);
      const paper = art.flat || art.glossy ? null : detectPaper(raster);
      if (paper) art = lookAtArt(raster, paper.quad);
      return { result: { width: raster.width, height: raster.height, fullWidth, fullHeight, paper, art } };
    },
    async preview({ key, geometry, tone, maxSide }) {
      const { small, scale } = photo(key);
      const page = straightenScan(small, scaled(geometry, scale), maxSide);
      const bitmap = await createImageBitmap(toImageData(correctTone(page, tone)));
      return { result: { bitmap }, transfer: [bitmap] };
    },
    async prepare({ key, geometry, tone, maxSide }, progress) {
      const { full } = photo(key);
      const id = JSON.stringify([key, geometry, maxSide]);
      progress('Straightening the page', 0.05);
      if (straight?.id !== id) straight = { id, page: straightenScan(full, geometry, maxSide) };
      const page = straight.page;
      const scan = correctTone(page, tone, (s, f) => progress(s, 0.15 + f * 0.6));
      progress('Storing the scan', 0.8);
      const prepared = await encode(scan, 'image/png');
      const original = await encode(page, 'image/jpeg');
      return { result: { prepared, straight: original, width: page.width, height: page.height }, transfer: [prepared.bitmap, original.bitmap] };
    },
    async extract({ scan, params, lightOnDark }, progress) {
      const raster = scan instanceof Blob ? (await decode(scan)).raster : scan;
      return { result: extractDrawing(raster, params, progress, lightOnDark) };
    },
    async areas({ ink, width, height, ends, gap }) {
      const result = findRegions(ink, width, height, ends, gap);
      return { result, transfer: [result.label.buffer] };
    },
    async paint({ key, object, light, page, k }) {
      let s = surfaces.get(key);
      if (!s) {
        s = makeSurface(object, object.fill!, patternUnit(page.width, page.height), k)!;
        surfaces.set(key, s);
        // Moving the lamp needs the latest ones only.
        if (surfaces.size > 60) surfaces.delete(surfaces.keys().next().value!);
      }
      const bitmap = await createImageBitmap(toImageData(lightSurface(s, object.fill!, light, page)));
      return { result: { bitmap, box: s.box }, transfer: [bitmap] };
    },
    async refine({ extracted, gaps, params, unit, previous }, progress) {
      return { result: refineDrawing(extracted, gaps, params, unit, previous ?? undefined, progress) };
    },
  };

  return async ({ id, job, payload }: Request) => {
    const send = (r: Reply, transfer: Transferable[] = []) => post(r, transfer);
    const start = performance.now();
    try {
      const run = handlers[job] as (p: unknown, progress: Progress) => Promise<{ result: unknown; transfer?: Transferable[] }>;
      const { result, transfer } = await run(payload, (stage, fraction) => send({ id, type: 'progress', stage, fraction }));
      send({ id, type: 'done', result, ms: performance.now() - start }, transfer);
    } catch (e) {
      send({ id, type: 'error', message: e instanceof Error ? e.message : 'The engine stopped unexpectedly.', missing: e instanceof MissingPhoto });
    }
  };
}
