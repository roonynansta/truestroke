import { describe, expect, it } from 'vitest';
import {
  addLayer,
  amend,
  averageWidth,
  canRemoveLayer,
  commit,
  createDocument,
  createHistory,
  createObject,
  displacementOf,
  distanceToObject,
  duplicateLayer,
  ellipsePath,
  eraseFromStroke,
  exportPdf,
  exportSvg,
  flatOf,
  hasVariableWidth,
  hitTest,
  inLasso,
  inRect,
  linePath,
  moveLayer,
  node,
  objectBounds,
  pathData,
  pathFromInput,
  rasterLayer,
  rectPath,
  redo,
  refineDrawing,
  refineObject,
  removeLayer,
  rotation,
  scaling,
  seal,
  setObjectWidth,
  snapPath,
  strokeOutline,
  transformObject,
  translation,
  undo,
  updateLayer,
  updateObjects,
  vectorLayer,
  DEFAULT_REFINE,
  DEFAULT_EXTRACT,
  DEFAULT_GEOMETRY,
  DEFAULT_TONE,
} from '@truestroke/core';
import type { TrueStrokeDocument, VectorLayer } from '@truestroke/core';
import { packProject, ProjectFormatError, unpackProject, validateDocument } from '@truestroke/project-format';
import { strToU8, zipSync } from 'fflate';
import { rawFrom } from '../helpers';

const stroke = (x0 = 10, y0 = 10, x1 = 110, y1 = 10, w = 4) => createObject({ kind: 'stroke', paths: [linePath({ x: x0, y: y0 }, { x: x1, y: y1 }, w)] });

describe('objects', () => {
  it('measures bounds with line width and hits only what is near', () => {
    const s = stroke();
    const b = objectBounds(s)!;
    [b.x, b.y, b.width, b.height].forEach((v, i) => expect(v).toBeCloseTo([8, 8, 104, 4][i]!));
    expect(distanceToObject(s, { x: 50, y: 11 })).toBe(0);
    expect(distanceToObject(s, { x: 50, y: 20 })).toBeCloseTo(8);
    expect(hitTest([s], { x: 50, y: 15 }, 5)).toBe(s);
    expect(hitTest([s], { x: 50, y: 40 }, 5)).toBeNull();
    expect(hitTest([{ ...s, locked: true }], { x: 50, y: 10 }, 5)).toBeNull();
  });
  it('marquee and lasso pick by what is drawn, not by empty corners', () => {
    const s = stroke(10, 10, 110, 110),
      t = stroke(10, 100, 40, 100);
    expect(inRect([s, t], { x: 75, y: 20, width: 25, height: 25 })).toEqual([]);
    expect(inRect([s, t], { x: 52, y: 51, width: 2, height: 2 })).toEqual([s]);
    expect(inRect([s, t], { x: 0, y: 90, width: 60, height: 20 })).toEqual([t]);
    const dense = createObject({ kind: 'stroke', paths: [ellipsePath(50, 50, 20, 20, 2)] });
    expect(
      inLasso(
        [dense, t],
        [
          { x: 20, y: 20 },
          { x: 80, y: 20 },
          { x: 80, y: 80 },
          { x: 20, y: 80 },
        ],
      ),
    ).toEqual([dense]);
  });
  it('transforms geometry, handles, widths and the traced original together', () => {
    const o = { ...stroke(), raw: [{ points: [10, 10, 4, 110, 10, 4], closed: false }] };
    const m = transformObject(o, scaling(2, 2, { x: 10, y: 10 }));
    expect(m.paths[0]!.nodes[1]).toMatchObject({ x: 210, y: 10, w: 8 });
    expect(m.raw![0]!.points).toEqual([10, 10, 8, 210, 10, 8]);
    const r = transformObject(o, rotation(Math.PI / 2, { x: 10, y: 10 })).paths[0]!.nodes[1]!;
    expect(r.x).toBeCloseTo(10);
    expect(r.y).toBeCloseTo(110);
    expect(transformObject(o, translation(5, 6)).paths[0]!.nodes[0]).toMatchObject({ x: 15, y: 16 });
    expect(o.paths[0]!.nodes[0]).toMatchObject({ x: 10, y: 10 });
  });
  it('changes average width but keeps its variation', () => {
    const p = linePath({ x: 0, y: 0 }, { x: 50, y: 0 }, 2);
    p.nodes[1]!.w = 6;
    const o = setObjectWidth(createObject({ kind: 'stroke', paths: [p] }), 8);
    expect(averageWidth(o)).toBeCloseTo(8);
    expect(o.paths[0]!.nodes[1]!.w / o.paths[0]!.nodes[0]!.w).toBeCloseTo(3);
    expect(hasVariableWidth(o.paths[0]!)).toBe(true);
  });
  it('erasing the middle of a stroke leaves two pieces; missing it changes nothing', () => {
    const s = stroke();
    const parts = eraseFromStroke(
      s,
      [
        { x: 60, y: 0 },
        { x: 60, y: 20 },
      ],
      6,
    )!;
    expect(parts).toHaveLength(2);
    const ends = parts.map(flatOf);
    expect(ends[0]![ends[0]!.length - 3]!).toBeLessThan(54.5);
    expect(ends[1]![0]!).toBeGreaterThan(65.5);
    expect(eraseFromStroke(s, [{ x: 60, y: 80 }], 6)).toBeNull();
    const ring = createObject({ kind: 'stroke', paths: [ellipsePath(50, 50, 30, 30, 2)] });
    const cut = eraseFromStroke(ring, [{ x: 80, y: 50 }], 5)!;
    expect(cut).toHaveLength(1);
    expect(cut[0]!.closed).toBe(false);
  });
  it('fits a drawn gesture with pressure', () => {
    const p = pathFromInput(
      Array.from({ length: 80 }, (_, i) => ({ x: i * 3, y: 40 * Math.sin(i / 12), pressure: i / 80 })),
      (q) => 1 + q.pressure * 9,
      0.4,
      1,
    );
    expect(p.nodes.length).toBeLessThan(20);
    expect(p.nodes[p.nodes.length - 1]!.w).toBeGreaterThan(7);
    expect(p.nodes[0]!.w).toBeLessThan(3);
    expect(pathFromInput([{ x: 5, y: 5, pressure: 0.5 }], () => 3, 0, 1).nodes).toHaveLength(1);
  });
  it('snaps to geometry with the explicit tool', () => {
    const wobbly = refineObject(
      createObject({
        kind: 'stroke',
        paths: [],
        raw: [rawFrom((t) => ({ x: 100 + 50 * Math.cos(t * 6.2832), y: 100 + 50 * Math.sin(t * 6.2832) }), 330, true, 1.5)],
      }),
      DEFAULT_REFINE,
      1,
    ).object.paths[0]!;
    const c = flatOf(snapPath(wobbly, 'circle'));
    for (let i = 0; i < c.length; i += 3) expect(Math.hypot(c[i]! - 100, c[i + 1]! - 100)).toBeCloseTo(50, 0);
    expect(snapPath(wobbly, 'line').nodes).toHaveLength(2);
    expect(snapPath(wobbly, 'rectangle').nodes).toHaveLength(4);
    expect(snapPath(wobbly, 'ellipse').closed).toBe(true);
    expect(snapPath(wobbly, 'arc').closed).toBe(false);
  });
  it('outline of a widening stroke has the right area', () => {
    const p = { closed: false, nodes: [node(0, 0, 4), node(100, 0, 12)] },
      o = strokeOutline(p)[0]!;
    let a = 0;
    for (let i = 0; i < o.length; i += 2) {
      const j = (i + 2) % o.length;
      a += o[i]! * o[j + 1]! - o[j]! * o[i + 1]!;
    }
    expect(Math.abs(a / 2)).toBeCloseTo(800 + (Math.PI * (4 + 36)) / 2, -1.2);
    expect(strokeOutline({ closed: true, nodes: ellipsePath(0, 0, 20, 20, 4).nodes })).toHaveLength(2);
  });
  it('displacement is measured from the traced line to the refined one', () => {
    const o = createObject({
      kind: 'stroke',
      paths: [linePath({ x: 0, y: 3 }, { x: 100, y: 3 }, 2)],
      raw: [{ closed: false, points: Array.from({ length: 51 }, (_, i) => [i * 2, 0, 2]).flat() }],
    });
    for (const q of displacementOf(o)[0]!) expect(q.d).toBeCloseTo(3);
  });
});

describe('layers', () => {
  const base = () => {
    let d = createDocument('Test', 100, 80);
    d = addLayer(d, vectorLayer('B'));
    return addLayer(d, rasterLayer('Photo', { role: 'original', asset: 'a1' }));
  };
  it('adds above, selects, renames, hides and reorders', () => {
    let d = base();
    expect(d.layers.map((l) => l.name)).toEqual(['Layer 1', 'B', 'Photo']);
    expect(d.activeLayer).toBe(d.layers[2]!.id);
    d = addLayer(d, vectorLayer('Mid'), d.layers[0]!.id);
    expect(d.layers[1]!.name).toBe('Mid');
    d = updateLayer(d, d.layers[1]!.id, (l) => ({ ...l, name: 'Ink', visible: false }));
    expect(d.layers[1]).toMatchObject({ name: 'Ink', visible: false });
    d = moveLayer(d, d.layers[1]!.id, 99);
    expect(d.layers[3]!.name).toBe('Ink');
  });
  it('protects the original photograph and the last layer', () => {
    const d = base(),
      photo = d.layers[2]!;
    expect(canRemoveLayer(d, photo)).toBe(false);
    expect(removeLayer(d, photo.id)).toBe(d);
    const one = createDocument('x', 10, 10);
    expect(removeLayer(one, one.layers[0]!.id)).toBe(one);
    expect(removeLayer(d, d.layers[1]!.id).layers).toHaveLength(2);
  });
  it('duplicates with new ids and no role', () => {
    let d = createDocument('x', 10, 10);
    const s = stroke();
    d = updateLayer(d, d.activeLayer, (l) => ({ ...(l as VectorLayer), role: 'refined', objects: [s] }));
    const c = duplicateLayer(d, d.activeLayer).layers[1] as VectorLayer;
    expect(c.role).toBeUndefined();
    expect(c.objects[0]!.id).not.toBe(s.id);
    expect(c.name).toBe('Layer 1 copy');
  });
  it('object updates touch only the layers involved', () => {
    let d = base();
    const s = stroke();
    d = updateLayer(d, d.layers[0]!.id, (l) => ({ ...(l as VectorLayer), objects: [s] }));
    const e = updateObjects(d, new Set([s.id]), () => null);
    expect((e.layers[0] as VectorLayer).objects).toHaveLength(0);
    expect(e.layers[1]).toBe(d.layers[1]);
    expect(updateObjects(d, new Set(['nope']), () => null)).toBe(d);
  });
});

describe('history', () => {
  it('undoes and redoes in order, and drops the redo branch after a new change', () => {
    let h = createHistory(0);
    h = commit(h, 1, 'a');
    h = commit(h, 2, 'b');
    h = undo(h);
    expect(h.present).toBe(1);
    expect(h.future[0]!.label).toBe('b');
    h = redo(h);
    expect(h.present).toBe(2);
    h = undo(undo(undo(h)));
    expect(h.present).toBe(0);
    h = commit(h, 9, 'c');
    expect(h.future).toHaveLength(0);
  });
  it('merges a dragged slider into one step until sealed', () => {
    let h = createHistory(0);
    for (let i = 1; i <= 5; i++) h = commit(h, i, 'Opacity', 'op');
    expect(h.past).toHaveLength(1);
    h = commit(seal(h), 6, 'Opacity', 'op');
    expect(h.past).toHaveLength(2);
    expect(undo(h).present).toBe(5);
    expect(amend(h, 7).past).toHaveLength(2);
  });
  it('honours its limit and ignores no-op commits', () => {
    let h = createHistory(0);
    for (let i = 1; i < 50; i++) h = commit(h, i, 'x', null, 10);
    expect(h.past).toHaveLength(10);
    expect(commit(h, h.present, 'same')).toBe(h);
  });
});

describe('re-refinement', () => {
  const ex = [0, 1, 2].map((i) =>
    createObject({
      id: `s${i}`,
      kind: 'stroke',
      paths: [linePath({ x: 0, y: i * 40 }, { x: 200, y: i * 40 }, 3)],
      raw: [rawFrom((t) => ({ x: 200 * t, y: i * 40 }), 200, false, 1)],
      sources: [`s${i}`],
      origin: 'scan',
    }),
  );
  it('keeps hand edits and deletions when settings change', () => {
    const first = refineDrawing(ex, [], DEFAULT_REFINE, 1).objects;
    expect(first).toHaveLength(3);
    const edited = { ...first[1]!, edited: true, paths: [linePath({ x: 0, y: 99 }, { x: 10, y: 99 }, 3)] };
    const again = refineDrawing(ex, [], { ...DEFAULT_REFINE, strength: 90 }, 1, [{ ...first[0]!, color: '#aa0000' }, edited]).objects;
    expect(again).toHaveLength(2);
    expect(again.find((o) => o.sources![0] === 's1')!.paths).toBe(edited.paths);
    expect(again.find((o) => o.sources![0] === 's0')!.color).toBe('#aa0000');
  });
});

const project = (): TrueStrokeDocument => {
  let d = createDocument('Cat & <friends>', 200, 100);
  d = updateLayer(d, d.activeLayer, (l) => ({
    ...(l as VectorLayer),
    objects: [
      { ...stroke(), group: { part: 'g_a1-3', word: 'g_a1-w1', line: 'g_a1-l1' } },
      { ...stroke(10, 50, 90, 70), opacity: 0.5, raw: [{ points: [1, 2, 3, 4, 5, 6], closed: false }], sources: ['q'], edited: true },
    ],
  }));
  d = addLayer(d, rasterLayer('Photo', { role: 'original', asset: 'img', opacity: 0.4 }));
  return {
    ...d,
    scan: {
      originalAsset: 'img',
      originalName: 'cat.jpg',
      originalWidth: 200,
      originalHeight: 100,
      ground: '#101828',
      straightAsset: null,
      preparedAsset: null,
      geometry: { ...DEFAULT_GEOMETRY, turns: 1 },
      tone: { ...DEFAULT_TONE, noise: 77 },
      extract: DEFAULT_EXTRACT,
      refine: { ...DEFAULT_REFINE, strength: 12 },
      gaps: [],
      stats: null,
      metrics: null,
      gapsJoined: 2,
      extractKey: 'k',
      refineKey: null,
    },
  };
};
const img = { id: 'img', type: 'image/png', bytes: new Uint8Array([137, 80, 78, 71, 1, 2, 3]) };

describe('project files', () => {
  it('round-trips every part of a project', async () => {
    const d = project(),
      back = await unpackProject(await packProject({ document: d, assets: [img, { ...img, id: 'unused' }], thumbnail: new Uint8Array([1]) }));
    expect(back.document).toEqual(d);
    expect(back.assets).toEqual([img]);
    expect(back.thumbnail).toEqual(new Uint8Array([1]));
  });
  it('refuses to pack a project whose image is missing', async () => {
    await expect(packProject({ document: project(), assets: [] })).rejects.toBeInstanceOf(ProjectFormatError);
  });
  it.each([
    ['random bytes', new Uint8Array(200).fill(7)],
    ['an empty file', new Uint8Array()],
    ['another zip', zipSync({ 'a.txt': strToU8('hi') })],
    ['a truncated project', zipSync({ 'manifest.json': strToU8('{"format":"truestroke-project","version":1}') })],
    ['broken JSON', zipSync({ 'manifest.json': strToU8('{"format":"truestroke-project","version":1}'), 'document.json': strToU8('{oops') })],
    ['a newer version', zipSync({ 'manifest.json': strToU8('{"format":"truestroke-project","version":99}'), 'document.json': strToU8('{}') })],
  ])('refuses %s with a plain message', async (_, bytes) => {
    const e = await unpackProject(bytes).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ProjectFormatError);
    expect((e as Error).message).toMatch(/\.$/);
  });
  it('cleans hostile values and keeps nothing it does not know', () => {
    const d = validateDocument({
      width: 50,
      height: 50,
      name: 7,
      evil: 1,
      background: 'url(x)',
      layers: [
        {
          type: 'vector',
          objects: [{ paths: [{ nodes: [{ x: 'a', y: 1e99, w: -4 }] }], color: '"><script>', group: { part: '<b>', word: 4 } }, null, { paths: 'no' }],
        },
      ],
    });
    const o = (d.layers[0] as VectorLayer).objects;
    expect(o).toHaveLength(1);
    expect(o[0]!.color).toBe('#1c1b1a');
    expect(o[0]!.group).toBeUndefined();
    expect(o[0]!.paths[0]!.nodes[0]).toMatchObject({ x: 0, y: 1e6, w: 0 });
    expect(d.background).toBe('#ffffff');
    expect('evil' in d).toBe(false);
    for (const bad of [null, {}, { width: 5, height: 5, layers: [] }, { width: 1e9, height: 5, layers: [{}] }])
      expect(() => validateDocument(bad)).toThrow(ProjectFormatError);
  });
});

describe('export', () => {
  const all = { x: 0, y: 0, width: 200, height: 100 };
  it('SVG holds real curves, escaped names and named layers', () => {
    const d = project(),
      svg = exportSvg(
        d,
        d.layers.filter((l) => l.type === 'vector'),
        { background: null, variableWidth: 'outline', layered: true, region: all, scale: 2 },
      );
    expect(svg).toContain('width="400"');
    expect(svg.match(/<path /g)).toHaveLength(2);
    expect(svg).toContain('stroke-width="4"');
    expect(svg).toContain('inkscape:label="Layer 1"');
    expect(svg).not.toContain('<friends>');
    expect(svg).not.toContain('<image');
    expect(svg).not.toContain('<rect');
  });
  it('SVG writes changing widths as an outline or a centre line, as asked', () => {
    let d = createDocument('v', 200, 100);
    const p = linePath({ x: 0, y: 0 }, { x: 50, y: 0 }, 2);
    p.nodes[1]!.w = 9;
    d = updateLayer(d, d.activeLayer, (l) => ({ ...(l as VectorLayer), objects: [createObject({ kind: 'stroke', paths: [p] })] }));
    const o = { background: '#ff0000', layered: false, region: all, scale: 1 };
    expect(exportSvg(d, d.layers, { ...o, variableWidth: 'outline' })).toContain('fill-rule="nonzero"');
    expect(exportSvg(d, d.layers, { ...o, variableWidth: 'centerline' })).toContain('stroke-width="5.5"');
    expect(exportSvg(d, d.layers, { ...o, variableWidth: 'outline' })).toContain('<rect');
    expect(pathData(rectPath({ x: 0, y: 0 }, { x: 5, y: 5 }, 1))).toBe('M0 0L5 0L5 5L0 5L0 0Z');
  });
  it('PDF has a valid cross-reference table and vector operators', () => {
    const d = project(),
      pdf = new TextDecoder('latin1').decode(exportPdf(d.layers, all, '#ffffff', 300, d));
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toMatch(/ c\n/);
    expect(pdf).toContain('/MediaBox[0 0 300 150]');
    const at = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(at, at + 4)).toBe('xref');
    [...pdf.matchAll(/^(\d{10}) 00000 n $/gm)].forEach((m, i) => expect(pdf.slice(Number(m[1]), Number(m[1]) + 7)).toBe(`${i + 1} 0 obj`));
  });
});
