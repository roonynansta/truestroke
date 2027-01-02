import { readdirSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import type { VectorObject } from '@truestroke/core';
import {
  DEFAULT_EXTRACT,
  EXTRACT_MODES,
  artworkRefineDefaults,
  detectPaper,
  edgeWidth,
  extractDrawing,
  isFrame,
  layOnBackdrop,
  lookAtArt,
  pixelUnit,
  refineDrawing,
  resizeRaster,
} from '@truestroke/core';
import { CARD_LINES, titleCard } from '../../scripts/lib/cards';
import { asJpeg } from '../../scripts/lib/logos';
import { overlap, paint } from '../../scripts/lib/overlap';
import { DRAWINGS } from '../../scripts/lib/drawings';
import { renderDrawing } from '../../scripts/lib/render';

const LOGO = { ...DEFAULT_EXTRACT, mode: 'logo' as const, ...EXTRACT_MODES.logo };
const groups = (list: VectorObject[], key: 'part' | 'word' | 'line') => new Set(list.map((o) => o.group?.[key]).filter(Boolean)).size;

describe('title cards', () => {
  it.each([
    ['tall and see-through', 1080, 1920, null],
    ['wide on dark', 1280, 720, '#1d1f21'],
    ['square on white', 1000, 1000, '#ffffff'],
  ])('takes one that is %s for a finished picture and knows its letters, words and lines', (_, w, h, ground) => {
    const src = titleCard(w, h, ground),
      cutOut = layOnBackdrop(src);
    expect(cutOut).toBe(ground === null);
    const look = lookAtArt(src, null, cutOut);
    expect(look).toMatchObject({ solid: true, simple: false });

    const found = extractDrawing(src, LOGO),
      { objects } = refineDrawing(found.objects, [], artworkRefineDefaults(w, h), pixelUnit(w, h));
    expect(overlap(src, paint(objects, w, h, found.ground!, 1).raster, found.ground!).iou).toBeGreaterThan(0.96);
    // White words on white paper below the card cannot be seen at all.
    const lines = CARD_LINES.slice(0, ground === '#ffffff' ? 3 : 4),
      words = lines.reduce((s, l) => s + l.split(' ').length, 0);
    expect(groups(objects, 'line')).toBe(lines.length);
    expect(Math.abs(groups(objects, 'word') - words)).toBeLessThanOrEqual(1);
    const letters = new Set(objects.filter((o) => o.group?.word).map((o) => o.group!.part)).size,
      written = lines.join('').replace(/[^A-Z0-9]/g, '').length;
    expect(Math.abs(letters - written)).toBeLessThanOrEqual(2);
    expect(objects.every((o) => o.group)).toBe(true);
    // The edge lies under everything.
    expect(isFrame(objects[0]!)).toBe(true);
    expect(objects.length).toBeLessThan(170);
  });

  it('traces an enlarged, soft copy with few shapes', async () => {
    const small = resizeRaster(titleCard(1280, 720, '#1d1f21'), 560, 315),
      tiny = createCanvas(560, 315),
      large = createCanvas(1280, 720),
      g = large.getContext('2d'),
      bits = tiny.getContext('2d').createImageData(560, 315);
    bits.data.set(small.data);
    tiny.getContext('2d').putImageData(bits, 0, 0);
    g.imageSmoothingQuality = 'high';
    g.drawImage(tiny, 0, 0, 1280, 720);
    const soft = await asJpeg({ width: 1280, height: 720, data: new Uint8ClampedArray(g.getImageData(0, 0, 1280, 720).data) }, 88);
    expect(edgeWidth(soft)).toBeGreaterThan(2);
    expect(lookAtArt(soft).solid).toBe(true);
    const found = extractDrawing(soft, LOGO);
    expect(overlap(soft, paint(found.objects, 1280, 720, found.ground!, 1).raster, found.ground!).iou).toBeGreaterThan(0.9);
    expect(found.objects.length).toBeLessThan(260);
    expect(groups(found.objects, 'line')).toBe(4);
  });

  it('takes none of the samples for a finished picture', async () => {
    for (const f of readdirSync('apps/studio/public/samples').filter((n) => !n.includes('thumb'))) {
      const im = await loadImage(`apps/studio/public/samples/${f}`),
        g = createCanvas(im.width, im.height).getContext('2d');
      g.drawImage(im, 0, 0);
      const src = { width: im.width, height: im.height, data: new Uint8ClampedArray(g.getImageData(0, 0, im.width, im.height).data) };
      expect(lookAtArt(src, detectPaper(src)?.quad ?? null).solid, f).toBe(false);
      expect(lookAtArt(src).solid, f).toBe(false);
    }
  });
  it('still takes drawings on paper for drawings', () => {
    for (const d of DRAWINGS) {
      const { image } = renderDrawing(d, 700),
        page = detectPaper(image);
      expect(lookAtArt(image, page?.quad ?? null).solid, d.id).toBe(false);
      expect(lookAtArt(image).solid, d.id).toBe(false);
    }
  });
});
