import { describe, expect, it } from 'vitest';
import type { ExtractParams } from '@truestroke/core';
import {
  colourfulness,
  correctTone,
  DEFAULT_EXTRACT,
  DEFAULT_TONE,
  extractDrawing,
  findSurroundings,
  fromHex,
  inkDirection,
  inkDistance,
  inkMap,
  pixelUnit,
} from '@truestroke/core';
import { DRAWINGS } from '../../scripts/lib/drawings';
import { notebookPhoto } from '../../scripts/lib/notebook';
import { penDrawing, PENS } from '../../scripts/lib/pens';
import { DAYLIGHT, INDOORS, phonePhoto } from '../../scripts/lib/phone';
import { renderDrawing } from '../../scripts/lib/render';
import { score } from '../../scripts/lib/score';

/** Synthetic drawings in simulated phone photos: noise, warm light, a shadow, JPEG. App defaults throughout. */
const lines = (photo: Parameters<typeof correctTone>[0], more: Partial<ExtractParams> = {}) =>
  extractDrawing(correctTone(photo, DEFAULT_TONE), { ...DEFAULT_EXTRACT, ...more });
const takenBy = (hex: string) => inkDirection(fromHex(hex).map((v) => 255 - v) as [number, number, number]);

describe('coloured pens and light pressure', () => {
  it.each(['red', 'blue', 'green', 'orange', 'sky blue', 'pencil'])('finds faint %s lines in an indoor photo', async (pen) => {
    const r = renderDrawing(penDrawing(pen, 'faint'), 1000);
    const { objects } = lines(await phonePhoto(r.image, INDOORS));
    const s = score(r, objects);
    expect(s.recall).toBeGreaterThan(0.9);
    expect(s.precision).toBeGreaterThan(0.95);
  });

  it('makes nothing up on empty paper', async () => {
    for (const look of [DAYLIGHT, INDOORS]) {
      const r = renderDrawing({ ...penDrawing('red', 'firm'), lines: [] }, 800);
      expect(lines(await phonePhoto(r.image, look)).objects.length).toBeLessThanOrEqual(1);
    }
  });

  it.each(['red', 'blue', 'green'])('keeps the colour of a %s pen, and black stays black', async (pen) => {
    const r = renderDrawing(penDrawing(pen, 'light'), 800);
    const { stats, objects } = lines(await phonePhoto(r.image, DAYLIGHT));
    expect(stats.inks).toHaveLength(1);
    expect(inkDistance(takenBy(stats.inks[0]!.color), inkDirection(PENS[pen]!.map((v) => 255 - v) as [number, number, number]))).toBeLessThan(0.35);
    expect(new Set(objects.map((o) => o.color)).size).toBe(1);
    const one = lines(await phonePhoto(r.image, DAYLIGHT), { colors: 'one' });
    expect(new Set(one.objects.map((o) => o.color))).toEqual(new Set([DEFAULT_EXTRACT.color]));
    const black = lines(await phonePhoto(renderDrawing(penDrawing('black', 'light'), 800).image, DAYLIGHT));
    expect(black.stats.inks.map((k) => k.color)).toEqual([DEFAULT_EXTRACT.color]);
  });

  it('tells two pens apart and leaves one out on request', async () => {
    const base = penDrawing('red', 'firm'),
      two = { ...base, lines: base.lines.map((l, i) => (i % 2 ? { ...l, ink: PENS.blue! } : l)) };
    const photo = await phonePhoto(renderDrawing(two, 800).image, DAYLIGHT);
    const all = lines(photo);
    expect(all.stats.inks).toHaveLength(2);
    expect(all.stats.inks.every((k) => colourfulness(takenBy(k.color)) > 0.2)).toBe(true);
    const gone = all.stats.inks[0]!.color,
      rest = lines(photo, { skipInks: [gone] });
    expect(rest.objects.length).toBe(all.objects.filter((o) => o.color !== gone).length);
    expect(rest.stats.inks.find((k) => k.skipped)?.color).toBe(gone);
  });
});

describe('ruled paper', () => {
  const look = { ...INDOORS, noise: 3, rules: 46, margin: true, dark: 0 };
  it.each([false, true])('takes the rules out from under a pale red drawing (upright: %s)', async (upright) => {
    const { photo, drawing } = await notebookPhoto(penDrawing('red', 'light', '01'), 1000, { ...look, upright, margin: !upright });
    const found = lines(photo),
      s = score(drawing, found.objects);
    expect(found.stats.printedLines).toBeGreaterThanOrEqual(20);
    expect(s.recall).toBeGreaterThan(0.93);
    expect(s.precision).toBeGreaterThan(0.93);
    // Strokes are carried across the rules instead of being cut at each one.
    expect(found.objects.length).toBeLessThan(DRAWINGS[0]!.lines.length * 3 + 6);
    // Never forced: they can be kept.
    const kept = lines(photo, { printed: 'keep' });
    expect(kept.stats.printedLines).toBe(0);
    expect(score(drawing, kept.objects).precision).toBeLessThan(0.7);
  });
  it('ignores a dark knee at the edge of the photo', async () => {
    const { photo, drawing } = await notebookPhoto(penDrawing('red', 'light', '01'), 1000, { ...look, upright: true, margin: false, dark: 90 });
    expect(score(drawing, lines(photo).objects).precision).toBeGreaterThan(0.9);
    const off = findSurroundings(inkMap(photo), pixelUnit(1000, 1000))!;
    expect(off[30 * 1000 + 500]).toBe(1);
    expect(off[400 * 1000 + 500]).toBe(0);
  });
  it('leaves drawings on plain paper alone', () => {
    for (const d of DRAWINGS) {
      const { stats } = lines(renderDrawing(d, 700).image);
      expect(stats.printedLines, d.id).toBe(0);
    }
  });
});
