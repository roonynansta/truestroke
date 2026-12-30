import { describe, expect, it } from 'vitest';
import type { VectorObject } from '@truestroke/core';
import {
  createObject,
  ellipsePath,
  exportSvg,
  createDocument,
  fillStyle,
  findRegions,
  lineEnds,
  linePath,
  LOGO_THEMES,
  logoLook,
  looseLines,
  makeSurface,
  objectBounds,
  readAreas,
  rectPath,
  lightSurface,
  tidyRegions,
  vectorLayer,
} from '@truestroke/core';
import { drawObjects } from '../../scripts/lib/raster-vector';

const S = 600,
  line = (x0: number, y0: number, x1: number, y1: number) => createObject({ kind: 'stroke', paths: [linePath({ x: x0, y: y0 }, { x: x1, y: y1 }, 6)] }),
  box = (x0: number, y0: number, x1: number, y1: number) => createObject({ kind: 'stroke', paths: [rectPath({ x: x0, y: y0 }, { x: x1, y: y1 }, 6)] }),
  ring = (x: number, y: number, r: number) => createObject({ kind: 'stroke', paths: [ellipsePath(x, y, r, r, 6)] });
function regions(list: VectorObject[], gap = 12) {
  const seen = drawObjects(list, S, S, undefined, () => [0, 0, 0]),
    ink = Uint8Array.from({ length: S * S }, (_, i) => 255 - seen.data[i * 4]!);
  return findRegions(ink, S, S, lineEnds(list, 1), gap);
}
const roles = (list: VectorObject[]) => readAreas(tidyRegions(regions(list), regions(list, 60))).map((a) => a.role);

describe('reading a drawing as a logo', () => {
  it('tells a frame, its ground, a sun and a word on a banner apart', () => {
    const badge = [
      box(60, 60, 540, 400),
      box(100, 100, 500, 360),
      ring(400, 170, 40),
      box(30, 420, 570, 540),
      box(120, 450, 180, 510),
      box(200, 450, 260, 510),
      box(280, 450, 340, 510),
    ];
    const found = roles(badge).sort();
    expect(found).toEqual(['back', 'banner', 'frame', 'letter', 'letter', 'letter', 'round']);
  });
  it('does not take the shape itself for a view behind it', () => {
    expect(roles([box(100, 100, 500, 500), ring(300, 300, 50)])).not.toContain('back');
  });
  it('closes a body that stays open at the bottom', () => {
    const open = [line(200, 100, 200, 500), line(200, 100, 400, 100), line(400, 100, 400, 500), line(200, 500, 270, 500), line(330, 500, 400, 500)];
    expect(readAreas(regions(open))).toHaveLength(0);
    expect(roles(open)).toHaveLength(1);
  });
  it('takes shading for a part of the area it lies in, and a wheel for a wheel', () => {
    const shade = [
      box(60, 60, 540, 540),
      ...[0, 1, 2, 3, 4].flatMap((i) => [line(300, 300 + i * 30, 440, 300 + i * 30), line(310 + i * 30, 290, 310 + i * 30, 430)]),
    ];
    expect(readAreas(regions(shade)).length).toBeGreaterThan(10);
    expect(roles(shade)).toHaveLength(1);
    const wheel = [box(60, 60, 540, 540), ring(300, 300, 60), line(240, 300, 360, 300), line(300, 240, 300, 360)];
    expect(roles(wheel)).toHaveLength(5);
  });
  it('finds the lines that stand alone', () => {
    const list = [box(100, 100, 300, 300), line(300, 200, 500, 200)],
      loose = looseLines(regions(list), list, 1);
    expect(loose).toHaveLength(1);
    expect(objectBounds(loose[0]!)!.width).toBeGreaterThan(190);
  });
});

describe('the logo look', () => {
  const list = [box(60, 60, 540, 400), box(100, 100, 500, 360), ring(400, 170, 40)];
  it.each(LOGO_THEMES.map((t) => [t.name, t] as const))('%s gives every area a colour that fades', (_, theme) => {
    const look = logoLook(regions(list), theme, { width: S, height: S }, 1);
    expect(look.areas).toHaveLength(3);
    for (const o of look.areas) {
      expect(o.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(o.fill!.color2).not.toBe(o.color);
    }
    expect(look.edge.width).toBeGreaterThan(2);
    const d = { ...createDocument('d', S, S), layers: [vectorLayer('Colour', { role: 'colour' as const, objects: look.areas, edge: look.edge })] };
    expect(
      exportSvg(d, d.layers, { background: null, variableWidth: 'outline', layered: true, region: { x: 0, y: 0, width: S, height: S }, scale: 1 }),
    ).not.toMatch(/NaN|undefined/);
  });
  it('is lighter at the upper edge and darker at the lower one', () => {
    const { color: _c, ...fill } = fillStyle('glossy'),
      o = createObject({ kind: 'shape', color: '#808080', fill: { ...fill, color2: '#808080' }, paths: [rectPath({ x: 0, y: 0 }, { x: 200, y: 120 }, 1)] }),
      s = makeSurface(o, o.fill!, 20, 1)!,
      p = lightSurface(s, o.fill!, null, { width: 200, height: 120 }),
      at = (x: number, y: number) => p.data[(Math.round(y - s.box.y) * p.width + Math.round(x - s.box.x)) * 4]!;
    expect(at(100, 4)).toBeGreaterThan(at(100, 60) + 15);
    // The very edge catches a little light again, so the darkest place lies just above it.
    expect(Math.min(...[102, 105, 108, 111, 114, 117].map((y) => at(100, y)))).toBeLessThan(at(100, 60) - 10);
  });
});
