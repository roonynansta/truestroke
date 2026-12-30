import { describe, expect, it } from 'vitest';
import type { TextStyle, VectorObject } from '@truestroke/core';
import {
  bandsOf,
  byHand,
  capHeight,
  createDocument,
  exportPdf,
  exportSvg,
  fullBounds,
  hitTest,
  layoutText,
  missingLetters,
  multiply,
  objectBounds,
  pathBounds,
  rotation,
  scaling,
  setText,
  textAt,
  textObject,
  textStyle,
  transformObject,
  translation,
  unionBounds,
  vectorLayer,
} from '@truestroke/core';
import { packProject, unpackProject } from '@truestroke/project-format';
import { drawPage, fontOf } from '../../scripts/lib/page';

const FONTS = ['anton', 'luckiest-guy', 'bangers', 'fredoka', 'bungee', 'black-ops-one', 'saira-stencil-one', 'permanent-marker', 'pixelify-sans'];
const make = (t: Partial<TextStyle>, x = 0, y = 0, init: Partial<VectorObject> = {}) => {
  const s = textAt(x, y, t);
  return textObject(s, fontOf(s.font), init)!;
};
const near = (a: number, b: number, by = 0.6) => expect(Math.abs(a - b)).toBeLessThan(by);

describe('text', () => {
  it.each(FONTS)('%s sets every letter an English or French title needs', (id) => {
    const f = fontOf(id);
    expect(missingLetters('ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789 !?.,:;\'"-+&%$€#()/ éèêëàâçîïôûùüœÉÈÀÇ', f)).toEqual([]);
    const b = objectBounds(make({ font: id, value: 'H', size: 100 }))!;
    // The size is the height of a capital.
    near(b.height, 100, 14);
    for (const p of layoutText(textStyle({ font: id, value: 'Ça va ? 100 %' }), f))
      for (const n of p.nodes) expect([n.x, n.y, n.inX, n.inY, n.outX, n.outY].every(Number.isFinite)).toBe(true);
  });

  it('keeps its anchor when the words change', () => {
    const mid = (o: VectorObject) => {
      const b = objectBounds(o)!;
      return b.x + b.width / 2;
    };
    const o = make({ value: 'HOH', size: 50 }, 400, 300);
    near(mid(o), 400);
    near(mid(setText(o, { value: 'HOOOOOOH' }, fontOf('anton'))), 400);
    const left = make({ value: 'HI', align: 'left' }, 100, 100),
      right = make({ value: 'IH', align: 'right' }, 900, 100);
    near(objectBounds(setText(left, { value: 'HELLO THERE' }, fontOf('anton')))!.x, objectBounds(left)!.x);
    near(
      objectBounds(setText(right, { value: 'OH OH OH' }, fontOf('anton')))!.x + objectBounds(setText(right, { value: 'OH OH OH' }, fontOf('anton')))!.width,
      900,
      8,
    );
  });

  it('keeps moves, turns and scales when the words change', () => {
    const o = make({ value: 'HOH', size: 40 }, 200, 200),
      turned = transformObject(transformObject(o, rotation(Math.PI / 2, { x: 200, y: 200 })), scaling(2, 2, { x: 200, y: 200 })),
      next = setText(turned, { value: 'HOOH' }, fontOf('anton')),
      b = objectBounds(next)!;
    expect(b.height).toBeGreaterThan(b.width);
    near(b.x + b.width / 2, 200, 2);
    near(capHeight(next.text!), 80);
    // The curves are the ones the settings describe.
    const again = setText(next, {}, fontOf('anton'));
    expect(objectBounds(again)).toEqual(objectBounds(next));
  });

  it('fills the room it was given until a size is chosen', () => {
    const o = make({ value: 'HI', fit: { width: 300, height: 100 }, size: 10 });
    const a = objectBounds(o)!;
    expect(Math.max(a.width / 300, a.height / 100)).toBeCloseTo(1, 1);
    const long = objectBounds(setText(o, { value: 'A MUCH LONGER TITLE' }, fontOf('anton')))!;
    near(long.width, 300, 3);
    const own = setText(o, { size: 20 }, fontOf('anton'));
    expect(own.text!.fit).toBeUndefined();
    near(capHeight(own.text!), 20, 0.01);
  });

  it('bends over an arch, hangs, and stands on a ring', () => {
    const flat = objectBounds(make({ value: 'HHHHHHHH' }))!,
      up = make({ value: 'HHHHHHHH', curve: 60 }),
      down = make({ value: 'HHHHHHHH', curve: -60 });
    expect(objectBounds(up)!.height).toBeGreaterThan(flat.height * 1.6);
    const middleTop = (o: VectorObject) => Math.min(...o.paths.slice(3, 5).flatMap((p) => p.nodes.map((n) => n.y))),
      endTop = (o: VectorObject) => Math.min(...o.paths[0]!.nodes.map((n) => n.y));
    expect(middleTop(up)).toBeLessThan(endTop(up));
    expect(middleTop(down)).toBeGreaterThan(endTop(down));
    const ring = make({ value: 'HOHOHO', size: 10, ring: 100 }, 500, 500);
    for (const p of ring.paths) {
      const b = pathBounds(p, false)!,
        r = Math.hypot(b.x + b.width / 2 - 500, b.y + b.height / 2 - 500);
      expect(r).toBeGreaterThan(98);
      expect(r).toBeLessThan(113);
    }
  });

  it('is picked up between its letters, and stops being text once bent by hand', () => {
    const o = make({ value: 'H H', size: 100 }),
      b = objectBounds(o)!;
    expect(hitTest([o], { x: b.x + b.width / 2, y: b.y + b.height / 2 }, 1)).toBe(o);
    expect(byHand(o).text).toBeUndefined();
    expect(byHand(o).edited).toBe(true);
  });

  it('multiplies matrices the way it applies them', () => {
    const a = rotation(0.4, { x: 3, y: 9 }),
      b = multiply(scaling(2, 0.5, { x: 1, y: 1 }), translation(5, 6)),
      both = multiply(a, b),
      at = (m: typeof a, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] as const;
    const once = at(both, 7, 11),
      twice = at(a, ...at(b, 7, 11));
    near(once[0], twice[0], 1e-9);
    near(once[1], twice[1], 1e-9);
  });
});

describe('outlines, blocks and sticker edges', () => {
  const trim = { outline: { color: '#000000', width: 6 }, block: { color: '#0000ff', x: 20, y: 30 } };
  const page = (o: VectorObject, edge?: { color: string; width: number }) => ({
    ...createDocument('t', 400, 200, '#ffffff'),
    layers: [vectorLayer('a', { objects: [o], ...(edge ? { edge } : {}) })],
  });
  const pixel = (d: ReturnType<typeof page>, x: number, y: number) => [...drawPage(d, 1).getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3)];

  it('lays them under the letters and counts them in the size', () => {
    const o = make({ value: 'I', size: 100 }, 200, 90, { color: '#ff0000', trim }),
      b = objectBounds(o)!,
      y = Math.round(b.y + b.height / 2);
    expect(bandsOf(o).map((q) => [q.color, q.grow, !!q.loops])).toEqual([
      ['#0000ff', 6, true],
      ['#0000ff', 6, false],
      ['#000000', 6, false],
    ]);
    expect(pixel(page(o), 200, y)).toEqual([255, 0, 0]);
    expect(pixel(page(o), Math.round(b.x) - 3, y)).toEqual([0, 0, 0]);
    // Half way along the block, where neither the letter nor its far end reaches.
    expect(pixel(page(o), Math.round(b.x + b.width) + 14, y + 20)).toEqual([0, 0, 255]);
    const f = fullBounds(o)!;
    near(f.width, b.width + 6 + 26);
    near(f.height, b.height + 6 + 36);
    // Scaling the letters scales what is under them.
    expect(transformObject(o, scaling(2, 2, { x: 0, y: 0 })).trim).toEqual({
      outline: { color: '#000000', width: 12 },
      block: { color: '#0000ff', x: 40, y: 60 },
    });
  });

  it('puts one edge around a whole layer, under everything on it', () => {
    const o = make({ value: 'I', size: 100 }, 200, 100, { color: '#ff0000' }),
      b = objectBounds(o)!;
    expect(pixel(page(o, { color: '#00ff00', width: 10 }), Math.round(b.x) - 7, 100)).toEqual([0, 255, 0]);
    expect(pixel(page(o, { color: '#00ff00', width: 10 }), 200, 100)).toEqual([255, 0, 0]);
  });

  it('survives SVG, PDF and a project file', async () => {
    const o = make({ value: 'Hey, you!', size: 60, curve: 20, slant: 8 }, 200, 100, { trim, color: '#ffd23f' }),
      d = page(o, { color: '#ffffff', width: 5 });
    const region = { x: 0, y: 0, width: 400, height: 200 },
      svg = exportSvg(d, d.layers, { background: null, variableWidth: 'outline', layered: false, region, scale: 1 });
    expect(svg).toContain('stroke-width="12"');
    expect(svg).toContain('stroke-width="22"');
    expect(svg).not.toMatch(/NaN|undefined/);
    const pdf = new TextDecoder('latin1').decode(exportPdf(d.layers, region, null, 200, d));
    expect(pdf).toMatch(/B\*\n/);
    expect(pdf).not.toMatch(/NaN|undefined/);
    const back = (await unpackProject(await packProject({ document: d, assets: [] }))).document.layers[0]!;
    if (back.type !== 'vector') throw new Error();
    expect(back.edge).toEqual({ color: '#ffffff', width: 5 });
    expect(back.objects[0]!.trim).toEqual(trim);
    expect(back.objects[0]!.text).toEqual(o.text);
    const b = unionBounds([objectBounds(setText(back.objects[0]!, {}, fontOf('anton')))])!;
    near(b.x, objectBounds(o)!.x);
  });

  it('reads damaged text settings as something harmless', async () => {
    const o = make({ value: 'Hi' });
    const bad = { ...o, text: { ...o.text, font: '../../etc', size: 'big', place: [1, 2], curve: 1e9 } } as never;
    const back = (await unpackProject(await packProject({ document: page(bad), assets: [] }))).document.layers[0]!;
    if (back.type !== 'vector') throw new Error();
    expect(back.objects[0]!.text).toMatchObject({ font: 'anton', size: 100, curve: 100, place: [1, 0, 0, 1, 0, 0] });
  });
});
