/** npx tsx scripts/try-colour.ts <out folder>: scans the invented badge sketch and colours it, to look at without a browser. */
import { mkdirSync } from 'node:fs';
import { Path2D, createCanvas } from '@napi-rs/canvas';
import type { LightState, Raster, VectorObject } from '@truestroke/core';
import {
  DEFAULT_EXTRACT,
  DEFAULT_TONE,
  MATERIALS,
  correctTone,
  defaultLight,
  extractDrawing,
  fillStyle,
  findRegions,
  lineEnds,
  paintFill,
  pathData,
  pixelUnit,
  refineDefaultsFor,
  refineDrawing,
  regionAt,
  regionObject,
} from '@truestroke/core';
import { BADGE } from './lib/badge';
import { writePng } from './lib/png';
import { drawObjects } from './lib/raster-vector';
import { renderDrawing } from './lib/render';

const out = process.argv[2]!;
mkdirSync(out, { recursive: true });
const S = 1500,
  sketch = renderDrawing(BADGE, S).image;
writePng(`${out}/1-sketch.png`, sketch);
const ex = extractDrawing(correctTone(sketch, DEFAULT_TONE), DEFAULT_EXTRACT),
  lines = refineDrawing(ex.objects, ex.gaps, refineDefaultsFor(S, S), pixelUnit(S, S)).objects;
const canvasOf = (r: Raster) => {
  const c = createCanvas(r.width, r.height),
    g = c.getContext('2d'),
    d = g.createImageData(r.width, r.height);
  d.data.set(r.data);
  g.putImageData(d, 0, 0);
  return c;
};
const k = 1,
  own = (o: VectorObject) => [1, 3, 5].map((i) => parseInt(o.color.slice(i, i + 2), 16)) as [number, number, number],
  black = drawObjects(lines, S, S, undefined, () => [0, 0, 0]),
  ink = new Uint8Array(S * S);
for (let i = 0; i < ink.length; i++) ink[i] = 255 - black.data[i * 4]!;
let t = performance.now();
const regions = findRegions(ink, S, S, lineEnds(lines, k), Number(process.argv[3] ?? 24));
console.log('regions', regions.size.filter((s) => s > 0).length, `${(performance.now() - t).toFixed(0)} ms`, 'open', regions.open.size);
{
  const map: Raster = { width: S, height: S, data: new Uint8ClampedArray(S * S * 4) };
  for (let i = 0; i < S * S; i++) {
    const l = regions.label[i]!,
      v = ink[i]! > 96 ? 0 : 1;
    map.data.set(
      regions.open.has(l) ? [240, 240, 240, 255] : [v * (60 + ((l * 73) % 190)), v * (60 + ((l * 131) % 190)), v * (60 + ((l * 37) % 190)), 255],
      i * 4,
    );
  }
  writePng(`${out}/2-areas.png`, map);
}
const plan: [number, number, string, string?, string?][] = [
  [160, 300, 'gold'],
  [320, 815, 'gold'],
  [230, 300, 'space'],
  [700, 180, 'space'],
  [660, 310, 'glow'],
  [330, 450, 'stone', '#8b6f63', '#4b3631'],
  [600, 460, 'stone', '#8b6f63', '#4b3631'],
  [470, 400, 'lava'],
  [470, 240, 'watercolour', '#8f8a99', '#e9e4ee'],
  [500, 545, 'grass'],
  [240, 650, 'fabric', '#c03a35', '#7f1f22'],
  [75, 700, 'fabric', '#a02c2b', '#661618'],
  [935, 700, 'fabric', '#a02c2b', '#661618'],
  [275, 700, 'steel'],
  [360, 700, 'steel'],
  [482, 700, 'steel'],
  [575, 700, 'steel'],
  [662, 700, 'steel'],
  [400, 765, 'stone'],
  [500, 830, 'ice', '#7cc4e8', '#1f6fae'],
];
const fills = plan.flatMap(([x, y, m, a, b]) => {
  const id = regionAt(regions, (x * S) / 1000, (y * S) / 1000);
  if (!id || regions.open.has(id)) return (console.log('open or nothing at', x, y), []);
  const { color, ...fill } = fillStyle(m as never);
  if (b) fill.color2 = b;
  const o = regionObject(regions, id, 1 / k, { color: a ?? color, fill });
  return o ? [o] : [];
});
const page = { width: S, height: S };
function draw(objects: VectorObject[], light: LightState | null, ground = '#ffffff', w = S, h = S) {
  const c = createCanvas(w, h),
    g = c.getContext('2d');
  g.fillStyle = ground;
  g.fillRect(0, 0, w, h);
  for (const o of objects) {
    const p = paintFill(o, light, page, 1)!;
    g.save();
    g.clip(new Path2D(o.paths.map(pathData).join('')), 'evenodd');
    g.drawImage(canvasOf(p.raster), p.box.x, p.box.y, p.box.width, p.box.height);
    g.restore();
  }
  return { width: w, height: h, data: new Uint8ClampedArray(g.getImageData(0, 0, w, h).data.buffer) } as Raster;
}
const light = defaultLight(S, S);
for (const [name, l] of [
  ['3-light-left', light],
  ['4-light-right-comic', { ...light, x: S * 0.85, y: S * 0.2, look: 'comic' }],
  ['5-no-light', null],
] as const) {
  t = performance.now();
  const r = draw(fills, l as LightState | null);
  console.log(name, `${(performance.now() - t).toFixed(0)} ms`);
  writePng(`${out}/${name}.png`, drawObjects(lines, S, S, r, own));
}
// Every material as a swatch.
const W = 250,
  cols = 6,
  rows = Math.ceil(MATERIALS.length / cols),
  sw = MATERIALS.map((m, i) => {
    const x = (i % cols) * W + 12,
      y = Math.floor(i / cols) * W + 12,
      s = W - 24,
      { color, ...fill } = fillStyle(m.id);
    return {
      ...fills[0]!,
      id: m.id,
      color,
      fill,
      paths: [
        {
          closed: true,
          nodes: [
            [x, y],
            [x + s, y],
            [x + s, y + s],
            [x, y + s],
          ].map(([px, py]) => ({ x: px!, y: py!, inX: 0, inY: 0, outX: 0, outY: 0, width: 1, corner: true })),
        },
      ],
    } as unknown as VectorObject;
  });
writePng(`${out}/6-materials.png`, draw(sw, light, '#ffffff', cols * W, rows * W));
