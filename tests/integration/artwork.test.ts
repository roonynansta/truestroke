import { describe, expect, it } from 'vitest';
import type { Raster } from '@truestroke/core';
import {
  artworkRefineDefaults,
  correctTone,
  DEFAULT_EXTRACT,
  DEFAULT_TONE,
  detectPaper,
  EXTRACT_MODES,
  extractDrawing,
  fromHex,
  lookAtArt,
  NEUTRAL_TONE,
  pixelUnit,
  refineDrawing,
} from '@truestroke/core';
import { DRAWINGS } from '../../scripts/lib/drawings';
import { asJpeg, chalkPhoto, emblem, glossyIcon, ICONS } from '../../scripts/lib/logos';
import { notebookPhoto } from '../../scripts/lib/notebook';
import { overlap, paint } from '../../scripts/lib/overlap';
import { penDrawing } from '../../scripts/lib/pens';
import { DAYLIGHT, INDOORS } from '../../scripts/lib/phone';
import { renderDrawing } from '../../scripts/lib/render';
import { score } from '../../scripts/lib/score';

const LOGO = { ...DEFAULT_EXTRACT, mode: 'logo' as const, ...EXTRACT_MODES.logo };
const trace = (src: Raster) => {
  const found = extractDrawing(src, LOGO),
    done = refineDrawing(found.objects, [], artworkRefineDefaults(src.width, src.height), pixelUnit(src.width, src.height)).objects;
  return { found, match: overlap(src, paint(done, src.width, src.height, found.ground!, 1).raster, found.ground!) };
};
const closeTo = (a: string, b: string) => Math.hypot(...fromHex(a).map((v, k) => v - fromHex(b)[k]!)) < 8;

describe('telling pictures apart', () => {
  it.each([
    ['white on black', '#000000', '#ffffff', true],
    ['white on red', '#c81e1e', '#ffffff', true],
    ['black on yellow', '#ffd400', '#111111', false],
    ['black on white', '#ffffff', '#111111', false],
  ])('knows a logo in %s', async (_, ground, main, lightOnDark) => {
    const clean = emblem(900, ground, { main });
    for (const src of [clean, await asJpeg(clean, 80)]) {
      const look = lookAtArt(src);
      expect(look).toMatchObject({ flat: true, solid: true, lightOnDark });
      expect(closeTo(look.ground, ground)).toBe(true);
    }
  });
  it('takes none of the paper drawings for a logo, or for light on dark', () => {
    for (const d of DRAWINGS) {
      const { image } = renderDrawing(d, 900),
        page = detectPaper(image);
      expect(lookAtArt(image, page?.quad ?? null), d.id).toMatchObject({ solid: false, lightOnDark: false });
    }
  });
  it('takes a dim phone photo of ruled paper for what it is', async () => {
    const { photo } = await notebookPhoto(penDrawing('red', 'light'), 1000, { ...INDOORS, rules: 34, upright: false, margin: true, dark: 0 });
    expect(lookAtArt(photo)).toMatchObject({ flat: false, lightOnDark: false });
  });
});

describe('logos and flat art', () => {
  it.each([
    ['white on black', '#000000', { main: '#ffffff' }, 5],
    ['white on red', '#c81e1e', { main: '#ffffff' }, 5],
    ['two colours', '#101828', { main: '#ffffff', second: '#ff7a00' }, 5],
    ['colours that touch', '#1a7a3a', { main: '#ffffff', second: '#ffd400', edge: '#101010' }, 0],
    ['black and grey', '#ffffff', { main: '#111111', second: '#888888' }, 5],
  ])('covers %s almost exactly, in its own colours', async (_, ground, inks, shapes) => {
    const clean = emblem(1000, ground, inks);
    for (const [src, least] of [
      [clean, 0.993],
      [await asJpeg(clean, 80), 0.975],
    ] as const) {
      const { found, match } = trace(src);
      expect(match.iou).toBeGreaterThan(least);
      expect(match.wrong).toBeLessThan(60);
      if (shapes) expect(found.objects).toHaveLength(shapes);
      expect(found.objects.every((o) => o.kind === 'shape')).toBe(true);
      for (const c of Object.values(inks)) expect(found.stats.inks.some((k) => closeTo(k.color, c))).toBe(true);
    }
  });
  it('keeps corners sharp and sides straight', () => {
    const { objects } = extractDrawing(emblem(1000, '#000000', { main: '#ffffff' }), LOGO);
    const nodes = objects.flatMap((o) => o.paths.flatMap((p) => p.nodes));
    for (const [x, y] of [
      [230, 400],
      [345, 535],
      [560, 400],
      [265, 620],
      [880, 400],
      [692, 620],
    ])
      expect(Math.min(...nodes.map((n) => (n.corner ? Math.hypot(n.x - x!, n.y - y!) : Infinity)))).toBeLessThan(1.2);
    // The V is seven straight sides, so it needs seven points and hardly more.
    const letter = objects.find((o) => o.paths[0]!.nodes.some((n) => Math.hypot(n.x - 230, n.y - 400) < 2))!;
    expect(letter.paths[0]!.nodes.length).toBeLessThanOrEqual(10);
  });
  it('leaves a colour out on request', () => {
    const src = emblem(700, '#101828', { main: '#ffffff', second: '#ff7a00' }),
      all = extractDrawing(src, LOGO),
      orange = all.stats.inks.find((k) => closeTo(k.color, '#ff7a00'))!,
      some = extractDrawing(src, { ...LOGO, skipInks: [orange.color] });
    expect(some.objects.length).toBe(all.objects.length - orange.strokes);
    expect(some.stats.inks.find((k) => k.color === orange.color)!.skipped).toBe(true);
  });
  it('is quiet about an empty picture', () => {
    const blank = { width: 64, height: 64, data: new Uint8ClampedArray(64 * 64 * 4).fill(255) };
    expect(extractDrawing(blank, LOGO).objects).toEqual([]);
    expect(lookAtArt(blank).solid).toBe(false);
  });
});

describe('light art on a dark ground', () => {
  it.each([
    ['daylight', DAYLIGHT],
    ['a dim room', INDOORS],
  ])('traces chalk on a board in %s', async (_, look) => {
    const { photo, drawing } = await chalkPhoto(1100, look),
      seen = lookAtArt(photo);
    expect(seen).toMatchObject({ lightOnDark: true, flat: false });
    const scan = correctTone(photo, { ...DEFAULT_TONE, invert: true });
    // The corrected board stays a board: dark, with light marks.
    expect(scan.data[4 * (20 * scan.width + 20)]).toBeLessThan(40);
    const found = extractDrawing(scan, DEFAULT_EXTRACT, undefined, true);
    expect(score(drawing, found.objects).f).toBeGreaterThan(0.97);
    expect(new Set(found.objects.map((o) => o.color))).toEqual(new Set(['#ffffff']));
  });
  it('keeps coloured chalk in its own colour', () => {
    const r = renderDrawing(penDrawing('blue', 'firm'), 800).image,
      data = r.data.map((v, i) => (i % 4 === 3 ? 255 : 255 - v));
    const found = extractDrawing({ ...r, data }, DEFAULT_EXTRACT, undefined, true);
    // The negative of blue ink on cream is yellow chalk on near black.
    const [red, , blue] = fromHex(found.stats.inks[0]!.color);
    expect(red - blue).toBeGreaterThan(60);
  });
});

describe('results that cannot be a drawing', () => {
  const logo = emblem(900, '#000000', { main: '#ffffff' });
  it('refuses to turn most of the page into ink, and says how much it was', () => {
    const { objects, stats } = extractDrawing(logo, DEFAULT_EXTRACT);
    expect(objects).toEqual([]);
    expect(stats.flooded).toBeGreaterThan(45);
  });
  it('does it all the same when told to', () => {
    const { objects, stats } = extractDrawing(logo, { ...DEFAULT_EXTRACT, dense: true });
    expect(objects.length).toBeGreaterThan(0);
    expect(stats.flooded).toBe(0);
  });
  it('never refuses the test drawings', () => {
    for (const d of DRAWINGS) expect(extractDrawing(renderDrawing(d, 700).image, DEFAULT_EXTRACT).stats.flooded, d.id).toBe(0);
  });
  it('passes a dark picture through unchanged when no correction is asked for', () => {
    const out = correctTone(logo, NEUTRAL_TONE);
    let worst = 0;
    for (let i = 0; i < out.data.length; i++) worst = Math.max(worst, Math.abs(out.data[i]! - logo.data[i]!));
    expect(worst).toBeLessThanOrEqual(3);
  });
});

describe('shiny logos', () => {
  const SIMPLE = { ...LOGO, simple: true },
    names = Object.keys(ICONS) as (keyof typeof ICONS)[];
  it.each(names)('knows a shaded %s, small or large, on white and on dark', async (name) => {
    for (const [size, ground] of [
      [140, '#ffffff'],
      [700, '#ffffff'],
      [300, '#20242c'],
    ] as const)
      expect(lookAtArt(await glossyIcon(name, size, ground)), `${size} ${ground}`).toMatchObject({ glossy: true, solid: true, simple: true });
  });
  it('keeps every shade to begin with when there is lettering inside', async () => {
    expect(lookAtArt(await glossyIcon('coin', 400, '#ffffff', true))).toMatchObject({ glossy: true, simple: false });
  });
  it.each(names.filter((n) => ICONS[n].corners.length))('gives a shaded %s an outline and one colour, with its corners where they belong', async (name) => {
    for (const size of [160, 600]) {
      const { objects, ground, stats } = extractDrawing(await glossyIcon(name, size), SIMPLE),
        { corners } = ICONS[name],
        inside = objects[1]!.paths[0]!.nodes;
      expect(ground).toBe('#ffffff');
      expect(objects.map((o) => o.kind)).toEqual(['shape', 'shape']);
      expect(stats.inks).toHaveLength(2);
      expect(inside).toHaveLength(corners.length);
      corners.forEach(([x, y], i) => {
        const [a, b] = [corners.at(i - 1)!, corners[(i + 1) % corners.length]!],
          turn = Math.abs(Math.atan2((a[0] - x) * (b[1] - y) - (a[1] - y) * (b[0] - x), (a[0] - x) * (b[0] - x) + (a[1] - y) * (b[1] - y)));
        // Sides within 1.5% of the size of where they belong; the tip of a sharp corner then moves further.
        expect(Math.min(...inside.map((n) => Math.hypot(n.x / size - x, n.y / size - y))), `${size}: ${x} ${y}`).toBeLessThan(0.015 / Math.sin(turn / 2));
      });
      // What is straight stays exactly straight, also after the Refine step.
      const refined = refineDrawing(objects, [], artworkRefineDefaults(size, size), pixelUnit(size, size)).objects;
      expect(refined.map((o) => o.paths)).toEqual(objects.map((o) => o.paths));
    }
  });
  it('draws a shaded coin as two true circles', async () => {
    const { objects } = extractDrawing(await glossyIcon('coin', 300), SIMPLE);
    expect(objects).toHaveLength(2);
    for (const [i, r] of [0.39, 0.34].entries())
      for (const n of objects[i]!.paths[0]!.nodes) expect(Math.abs(Math.hypot(n.x / 300 - 0.5, n.y / 300 - 0.5) - r)).toBeLessThan(0.012);
  });
  it('leaves out a colour that was switched off', async () => {
    const icon = await glossyIcon('star', 300),
      all = extractDrawing(icon, SIMPLE),
      one = extractDrawing(icon, { ...SIMPLE, skipInks: [all.stats.inks[1]!.color] });
    expect(one.objects.map((o) => o.color)).toEqual([all.objects[0]!.color]);
    expect(one.stats.inks.map((k) => k.skipped)).toEqual([false, true]);
  });
  it('never paints one with pencil lines, unless told to', async () => {
    const heart = correctTone(await glossyIcon('heart', 300), DEFAULT_TONE),
      stopped = extractDrawing(heart, DEFAULT_EXTRACT);
    expect(stopped.objects).toHaveLength(0);
    expect(stopped.stats.blobs).toBe(1);
    expect(extractDrawing(heart, { ...DEFAULT_EXTRACT, dense: true }).objects.length).toBeGreaterThan(0);
    for (const d of DRAWINGS) {
      const { image } = renderDrawing(d, 700);
      expect(extractDrawing(image, DEFAULT_EXTRACT).stats.blobs, d.id).toBe(0);
      expect(lookAtArt(image).glossy, d.id).toBe(false);
    }
  });
});
