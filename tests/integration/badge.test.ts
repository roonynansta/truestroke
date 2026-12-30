import { expect, it } from 'vitest';
import {
  correctTone,
  DEFAULT_EXTRACT,
  DEFAULT_TONE,
  extractDrawing,
  findRegions,
  lineEnds,
  pixelUnit,
  refineDefaultsFor,
  refineDrawing,
  regionAt,
} from '@truestroke/core';
import { BADGE } from '../../scripts/lib/badge';
import { drawObjects } from '../../scripts/lib/raster-vector';
import { renderDrawing } from '../../scripts/lib/render';

const S = 1500,
  unit = pixelUnit(S, S);
const ex = extractDrawing(correctTone(renderDrawing(BADGE, S).image, DEFAULT_TONE), DEFAULT_EXTRACT),
  lines = refineDrawing(ex.objects, ex.gaps, refineDefaultsFor(S, S), unit).objects;

it('calls a line closed only when its ends meet', () => {
  // The smoke once came out as two pieces, each shut with a straight line nobody drew.
  for (const o of ex.objects)
    for (const r of o.raw ?? [])
      if (r.closed) {
        const p = r.points,
          n = p.length;
        expect(Math.hypot(p[0]! - p[n - 3]!, p[1]! - p[n - 2]!)).toBeLessThan(6 * unit);
      }
});

it('finds every area of a sketched badge, loose corners and all', () => {
  const seen = drawObjects(lines, S, S, undefined, () => [0, 0, 0]),
    ink = Uint8Array.from({ length: S * S }, (_, i) => 255 - seen.data[i * 4]!),
    r = findRegions(ink, S, S, lineEnds(lines, 1), 24 * unit);
  const at = (x: number, y: number) => regionAt(r, x * 1.5, y * 1.5);
  const parts = {
    frame: at(152, 300),
    sky: at(230, 300),
    sun: at(660, 310),
    smoke: at(470, 240),
    'left slope': at(330, 450),
    lava: at(470, 400),
    'right slope': at(600, 460),
    hill: at(500, 545),
    ribbon: at(240, 650),
    'left tail': at(75, 700),
    'right tail': at(935, 700),
    E: at(275, 700),
    M: at(360, 700),
    B: at(482, 700),
    'second E': at(575, 700),
    R: at(662, 700),
    water: at(500, 830),
  };
  for (const [name, id] of Object.entries(parts)) expect(r.open.has(id), `${name} is closed`).toBe(false);
  expect(new Set(Object.values(parts)).size).toBe(Object.keys(parts).length);
});
