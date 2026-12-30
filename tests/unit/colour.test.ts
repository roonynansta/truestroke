import { describe, expect, it } from 'vitest';
import type { Layer, Point, VectorObject } from '@truestroke/core';
import {
  createDocument,
  createObject,
  defaultLight,
  ellipsePath,
  exportPdf,
  exportSvg,
  fillStyle,
  findRegions,
  isPainted,
  lineEnds,
  linePath,
  lightSurface,
  makeSurface,
  MATERIALS,
  objectBounds,
  paintFill,
  patternUnit,
  rectPath,
  regionAt,
  regionCover,
  regionObject,
  shapeArea,
  vectorLayer,
} from '@truestroke/core';
import { packProject, unpackProject } from '@truestroke/project-format';
import { drawObjects } from '../../scripts/lib/raster-vector';

const S = 300;
const line = (a: Point, b: Point, w = 6) => createObject({ kind: 'stroke', paths: [linePath(a, b, w)] });
const inkOf = (objects: VectorObject[]) => {
  const r = drawObjects(objects, S, S, undefined, () => [0, 0, 0]);
  return Uint8Array.from({ length: S * S }, (_, i) => 255 - r.data[i * 4]!);
};
const areasOf = (objects: VectorObject[], gap: number) => findRegions(inkOf(objects), S, S, lineEnds(objects, 1), gap);
/** Four sides of a square; the top one stops `open` pixels short of the corner. */
const box = (open: number) => [
  line({ x: 60, y: 60 }, { x: 240 - open, y: 60 }),
  line({ x: 240, y: 60 }, { x: 240, y: 240 }),
  line({ x: 240, y: 240 }, { x: 60, y: 240 }),
  line({ x: 60, y: 240 }, { x: 60, y: 60 }),
];

describe('the bucket', () => {
  it('fills a closed outline and nothing outside it', () => {
    const r = areasOf(box(0), 12),
      inside = regionAt(r, 150, 150);
    expect(r.open.has(inside)).toBe(false);
    expect(r.open.has(regionAt(r, 10, 10))).toBe(true);
    const area = shapeArea(regionObject(r, inside, 1, {})!);
    // Up to the middle of the lines: 180 x 180.
    expect(area).toBeGreaterThan(178 * 178);
    expect(area).toBeLessThan(183 * 183);
  });

  it('does not leak through a gap that is narrower than the setting', () => {
    for (const open of [6, 14, 22]) {
      const r = areasOf(box(open), 30);
      expect(r.open.has(regionAt(r, 150, 150)), `gap of ${open}`).toBe(false);
    }
    const wide = areasOf(box(90), 30);
    expect(wide.open.has(regionAt(wide, 150, 150))).toBe(true);
  });

  it('holds colour in where shapes, not strokes, leave the gap', () => {
    const bars = [
      createObject({ kind: 'shape', paths: [rectPath({ x: 60, y: 60 }, { x: 200, y: 72 }, 1)] }),
      createObject({ kind: 'shape', paths: [rectPath({ x: 212, y: 60 }, { x: 240, y: 72 }, 1)] }),
      createObject({ kind: 'shape', paths: [rectPath({ x: 228, y: 60 }, { x: 240, y: 240 }, 1)] }),
      createObject({ kind: 'shape', paths: [rectPath({ x: 60, y: 228 }, { x: 240, y: 240 }, 1)] }),
      createObject({ kind: 'shape', paths: [rectPath({ x: 60, y: 60 }, { x: 72, y: 240 }, 1)] }),
    ];
    const r = areasOf(bars, 24);
    expect(r.open.has(regionAt(r, 150, 150))).toBe(false);
  });

  it('leaves no white between neighbours', () => {
    const r = areasOf([...box(0), line({ x: 150, y: 60 }, { x: 150, y: 240 })], 12),
      a = regionAt(r, 100, 150),
      b = regionAt(r, 200, 150);
    expect(a).not.toBe(b);
    // Walking across the shared line, one area ends where the other begins.
    for (let x = 80; x < 220; x++) expect([a, b]).toContain(regionAt(r, x, 150));
  });

  it('is not cut up by a loose line inside an area', () => {
    const r = areasOf([...box(0), line({ x: 100, y: 150 }, { x: 180, y: 150 })], 40);
    expect(regionAt(r, 150, 100)).toBe(regionAt(r, 150, 200));
  });

  it('keeps a hole open', () => {
    const r = areasOf([...box(0), createObject({ kind: 'stroke', paths: [ellipsePath(150, 150, 40, 40, 6)] })], 12),
      ring = regionObject(r, regionAt(r, 80, 80), 1, {})!;
    expect(ring.paths).toHaveLength(2);
    expect(shapeArea(ring)).toBeCloseTo(regionCover(r, regionAt(r, 80, 80)), -3);
  });
});

const disc = (paint: Partial<VectorObject> = {}): VectorObject => {
  const { color, ...fill } = fillStyle('flat');
  return createObject({ kind: 'shape', origin: 'fill', color, fill: { ...fill, raise: 0.8 }, paths: [ellipsePath(150, 150, 100, 100, 1)], ...paint });
};
const page = { width: S, height: S };

describe('textures and light', () => {
  it('paints every material, each in its own way', () => {
    const seen = new Set<string>();
    for (const m of MATERIALS) {
      const { color, ...fill } = fillStyle(m.id),
        p = paintFill(disc({ color, fill }), defaultLight(S, S), page, 0.5)!;
      const at = (x: number, y: number) => [...p.raster.data.slice((y * p.raster.width + x) * 4, (y * p.raster.width + x) * 4 + 4)];
      expect(at(50, 50)[3]).toBe(255);
      seen.add(JSON.stringify([at(50, 50), at(40, 62), at(61, 38), at(30, 55)]));
    }
    expect(seen.size).toBe(MATERIALS.length);
  });

  it('is brighter on the side of the lamp, and follows it', () => {
    const o = disc(),
      s = makeSurface(o, o.fill!, patternUnit(S, S), 1)!,
      bright = (x: number, light: number) => {
        const r = lightSurface(s, o.fill!, { ...defaultLight(S, S), x: light, y: 150 }, page);
        return r.data[(Math.round((150 - s.box.y) * s.k) * s.width + Math.round((x - s.box.x) * s.k)) * 4]!;
      };
    expect(bright(58, 0)).toBeGreaterThan(bright(242, 0));
    expect(bright(242, 300)).toBeGreaterThan(bright(58, 300));
  });

  it('never turns a shadow black', () => {
    const o = disc({ color: '#e8413c' }),
      r = paintFill(o, { ...defaultLight(S, S), x: 0, y: 0, strength: 1 }, page, 1)!.raster;
    let low = 255;
    for (let i = 0; i < r.data.length; i += 4) low = Math.min(low, r.data[i]!);
    expect(low).toBeGreaterThan(40);
  });

  it('gives the same picture every time', () => {
    const a = paintFill(disc(), defaultLight(S, S), page, 0.5)!,
      b = paintFill(disc(), defaultLight(S, S), page, 0.5)!;
    expect(b.raster.data).toEqual(a.raster.data);
  });
});

describe('coloured drawings', () => {
  const doc = () => {
    const o = disc({ id: 'sun' }),
      d = createDocument('Badge', S, S);
    d.layers = [vectorLayer('Colour', { role: 'colour', objects: [o] }), ...d.layers];
    d.light = { ...defaultLight(S, S), x: 12, look: 'comic' };
    return d;
  };
  it('survive saving', async () => {
    const d = doc(),
      back = await unpackProject(await packProject({ document: d, assets: [], createdAt: 1, modifiedAt: 1 } as never));
    expect(back.document.light).toEqual(d.light);
    expect(back.document.layers[0]).toMatchObject({
      role: 'colour',
      objects: [{ origin: 'fill', fill: (d.layers[0] as { objects: VectorObject[] }).objects[0]!.fill }],
    });
  });
  it('are cut out along their own curve in SVG and PDF', () => {
    const d = doc(),
      o = (d.layers[0] as Extract<Layer, { type: 'vector' }>).objects[0]!,
      b = objectBounds(o)!;
    const opt = { background: null, variableWidth: 'outline' as const, layered: true, region: { x: 0, y: 0, width: S, height: S }, scale: 1 };
    const svg = exportSvg(d, d.layers, { ...opt, fills: new Map([['sun', { url: 'data:image/jpeg;base64,AA', box: b }]]) });
    expect(svg).toContain('<clipPath id="area-sun">');
    expect(svg).toContain('clip-path="url(#area-sun)"');
    expect(isPainted(o, d.light)).toBe(true);
    const pdf = new TextDecoder('latin1').decode(
      exportPdf(d.layers, opt.region, null, 300, page, new Map(), new Map([['sun', { jpeg: new Uint8Array([1, 2, 3]), width: 2, height: 2, box: b }]])),
    );
    expect(pdf).toContain('W* n');
    expect(pdf).toContain('/I0 Do');
    // One even colour without a lamp needs no picture at all.
    expect(isPainted(o, null)).toBe(false);
    expect(exportSvg({ ...d, light: { ...d.light!, on: false } }, d.layers, opt)).toContain('fill-rule="evenodd"');
  });
});
