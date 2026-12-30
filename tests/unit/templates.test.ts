import { describe, expect, it } from 'vitest';
import {
  artworkOf,
  checkPage,
  contrast,
  createDocument,
  createObject,
  exportPdf,
  exportSvg,
  fillStyle,
  fromTemplate,
  fullBounds,
  linePath,
  maskPaths,
  objectBounds,
  PAGE_SIZES,
  PALETTES,
  placeInto,
  rectPath,
  setText,
  TEMPLATES,
  timeStamp,
  transformObject,
  translation,
  unionBounds,
  vectorLayer,
} from '@truestroke/core';
import { packProject, unpackProject } from '@truestroke/project-format';
import { drawPage, fontOf } from '../../scripts/lib/page';

const cases = PAGE_SIZES.flatMap((size) => TEMPLATES.filter((t) => t.kind === size.kind).map((t) => [`${t.name}, ${size.name}`, t, size] as const));

describe('templates', () => {
  it.each(cases)('%s is sound in every set of colours', async (_, t, size) => {
    for (const palette of PALETTES) {
      const d = fromTemplate({ id: t.id, size, palette }, fontOf),
        objects = d.layers.flatMap((l) => (l.type === 'vector' ? l.objects : [])),
        words = objects.filter((o) => o.text);
      expect([d.width, d.height]).toEqual([size.width, size.height]);
      expect(words.length).toBeGreaterThan(0);
      for (const o of words) {
        const b = fullBounds(o)!;
        expect(b.x).toBeGreaterThan(0);
        expect(b.y).toBeGreaterThan(0);
        expect(b.x + b.width).toBeLessThan(d.width);
        expect(b.y + b.height).toBeLessThan(d.height);
        expect(o.locked).toBe(false);
      }
      for (const s of d.guide!.spots ?? []) expect(s.x >= 0 && s.y >= 0 && s.x + s.width <= d.width + 1 && s.y + s.height <= d.height + 1).toBe(true);
      // Our own layouts keep to the advice the app gives.
      const bare = drawPage({ ...d, layers: d.layers.map((l) => (l.type === 'vector' ? { ...l, objects: l.objects.filter((o) => !o.text) } : l)) }, 0.2),
        g = bare.getContext('2d');
      expect(
        checkPage(d, (o) => {
          const b = objectBounds(o)!,
            p = g.getImageData(b.x * 0.2, b.y * 0.2, Math.max(1, b.width * 0.2), Math.max(1, b.height * 0.2)).data,
            s = [0, 0, 0];
          for (let i = 0; i < p.length; i += 4) for (let c = 0; c < 3; c++) s[c]! += p[i + c]! / (p.length / 4);
          return s;
        }),
      ).toEqual([]);
    }
    const d = fromTemplate({ id: t.id, size }, fontOf),
      region = { x: 0, y: 0, width: d.width, height: d.height };
    expect(exportSvg(d, d.layers, { background: null, variableWidth: 'outline', layered: true, region, scale: 1 })).not.toMatch(/NaN|undefined/);
    expect(new TextDecoder('latin1').decode(exportPdf(d.layers, region, null, 400, d))).not.toMatch(/NaN|undefined/);
    const back = (await unpackProject(await packProject({ document: d, assets: [] }))).document;
    expect(back.guide).toEqual(d.guide);
    expect(back.layers.map((l) => (l.type === 'vector' ? l.objects.length : 0))).toEqual(d.layers.map((l) => (l.type === 'vector' ? l.objects.length : 0)));
  });
});

describe('the small-size check', () => {
  const youtube = PAGE_SIZES[0],
    page = () => fromTemplate({ id: 'plain', size: youtube }, fontOf);
  const change = (d: ReturnType<typeof page>, f: (o: ReturnType<typeof createObject>) => ReturnType<typeof createObject>) => ({
    ...d,
    layers: d.layers.map((l) => (l.type === 'vector' ? { ...l, objects: l.objects.map((o) => (o.text ? f(o) : o)) } : l)),
  });
  const kinds = (d: ReturnType<typeof page>) => checkPage(d, () => [30, 32, 36]).map((n) => n.kind);
  it('finds each thing people get wrong', () => {
    const d = page(),
      font = fontOf('fredoka');
    expect(kinds(d)).toEqual([]);
    expect(kinds(change(d, (o) => setText(o, { size: 24 }, font)))).toEqual(['small']);
    expect(kinds(change(d, (o) => setText(o, { value: 'I TRIED\nTO WIN IT\nALL IN\nONE DAY' }, font)))).toContain('crowded');
    const stamp = timeStamp(d);
    expect(kinds(change(d, (o) => transformObject(o, translation(stamp.x - 200, stamp.y - 300))))).toContain('corner');
    expect(kinds(change(d, (o) => transformObject(o, translation(-90, 0))))).toEqual(['edge']);
    expect(kinds(change(d, (o) => ({ ...o, color: '#3a3d45' })))).toEqual(['contrast']);
    // An outline that stands out makes up for it.
    expect(kinds(change(d, (o) => ({ ...o, color: '#3a3d45', trim: { outline: { color: '#ffffff', width: 14 } } })))).toEqual([]);
  });
  it('measures contrast the usual way', () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrast([120, 10, 30], [120, 10, 30])).toBe(1);
  });
});

describe('putting a drawing on another page', () => {
  const lines = createObject({ kind: 'stroke', paths: [linePath({ x: 100, y: 100 }, { x: 300, y: 500 }, 8)], raw: [{ points: [1, 1, 1], closed: false }] }),
    area = createObject({ kind: 'shape', origin: 'fill', paths: [rectPath({ x: 120, y: 120 }, { x: 280, y: 480 }, 1)], fill: fillStyle('brick') }),
    paper = createObject({ kind: 'shape', origin: 'fill', paths: [rectPath({ x: 0, y: 0 }, { x: 1000, y: 1000 }, 1)], fill: fillStyle('flat') });
  const doc = {
    ...createDocument('d', 1000, 1000),
    layers: [
      vectorLayer('Colour', { role: 'colour' as const, objects: [paper, area] }),
      vectorLayer('Extracted', { role: 'extracted' as const, objects: [lines] }),
      vectorLayer('Refined', { role: 'refined' as const, objects: [lines] }),
    ],
  };
  it('takes colour and lines, not the page or the raw tracing', () => {
    expect(artworkOf(doc)).toEqual([area, lines]);
  });
  it('fits the box, keeps proportions and forgets where it came from', () => {
    const put = placeInto(artworkOf(doc), { x: 600, y: 50, width: 400, height: 600 }, doc, { width: 1280, height: 720 }),
      b = unionBounds(put.map(fullBounds))!;
    expect(b.height).toBeCloseTo(600, 0);
    expect(b.x + b.width / 2).toBeCloseTo(800, 0);
    expect(put.every((o) => !o.raw && !o.sources)).toBe(true);
    expect(new Set(put.map((o) => o.id)).size).toBe(2);
    // Bricks stay as large on the drawing as they were.
    expect((put[0]!.fill!.scale * 1280) / 1000 / (600 / fullBounds(lines)!.height)).toBeCloseTo(1, 1);
  });
  it('cuts a see-through picture out along its edge', () => {
    const w = 200,
      h = 120,
      cover = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x - 60, y - 60) < 40 || Math.hypot(x - 160, y - 60) < 20) cover[y * w + x] = 255;
    const paths = maskPaths(cover, w, h, 2),
      b = objectBounds(createObject({ kind: 'shape', paths }))!;
    expect(paths).toHaveLength(2);
    expect(Math.abs(b.x - 40)).toBeLessThan(4);
    expect(Math.abs(b.width - 320)).toBeLessThan(6);
  });
});
