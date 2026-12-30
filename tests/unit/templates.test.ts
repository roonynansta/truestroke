import { readFileSync } from 'node:fs';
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
  placeInto,
  rectPath,
  setText,
  toTemplate,
  readTemplate,
  readPath,
  writePath,
  printTemplate,
  timeStamp,
  transformObject,
  translation,
  unionBounds,
  vectorLayer,
} from '@truestroke/core';
import { packProject, unpackProject } from '@truestroke/project-format';
import { fontOf } from '../../scripts/lib/page';
import { checkTemplateFile, templateFiles, templateOf } from '../../scripts/lib/templates';

const TEMPLATES = templateFiles().map((f) => checkTemplateFile(f)),
  cases = PAGE_SIZES.flatMap((size) =>
    TEMPLATES.flatMap(({ template: t }) => (t && t.kind === size.kind ? [[`${t.name}, ${size.name}`, t, size] as const] : [])),
  );

describe('templates', () => {
  // The same check as `npm run templates`: format, letters, edges of the page and the app's own advice, in all six sets.
  it.each(templateFiles().map((f, i) => [f.split('/').pop()!, i] as const))('%s has nothing to put right', (_, i) => {
    expect(TEMPLATES[i]!.problems).toEqual([]);
  });
  it('has a name of its own for each', () => {
    const ids = TEMPLATES.map((t) => t.template!.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(12);
  });
  it.each(cases)('%s can be exported and stored', async (_, t, size) => {
    const d = fromTemplate({ template: t, size }, fontOf),
      region = { x: 0, y: 0, width: d.width, height: d.height };
    expect(exportSvg(d, d.layers, { background: null, variableWidth: 'outline', layered: true, region, scale: 1 })).not.toMatch(/NaN|undefined/);
    expect(new TextDecoder('latin1').decode(exportPdf(d.layers, region, null, 400, d))).not.toMatch(/NaN|undefined/);
    const back = (await unpackProject(await packProject({ document: d, assets: [] }))).document;
    expect(back.guide).toEqual(d.guide);
    expect(back.layers.map((l) => (l.type === 'vector' ? l.objects.length : 0))).toEqual(d.layers.map((l) => (l.type === 'vector' ? l.objects.length : 0)));
  });
});

describe('template files from other people', () => {
  const good = () => ({
    format: 'truestroke-template',
    version: 1,
    id: 'my-first',
    name: 'My first',
    about: 'A word on a red page',
    author: 'Ada',
    kind: 'thumbnail',
    colours: 'sun',
    parts: [
      { shape: 'page', color: 'back' },
      { text: 'HELLO', font: 'anton', x: 10, y: 20, width: 40, height: 30, color: '#ffffff' },
    ] as Record<string, unknown>[],
  });
  it('reads a short one', () => {
    const { template, problems } = readTemplate(JSON.stringify(good()));
    expect(problems).toEqual([]);
    expect(template).toMatchObject({ id: 'my-first', author: 'Ada', parts: [{ shape: 'page' }, { text: 'HELLO', align: 'center' }] });
  });
  it('reads the example in the guide', () => {
    const [, example] = /```json\n([\s\S]*?)```/.exec(readFileSync('templates/README.md', 'utf8'))!;
    expect(readTemplate(example!).problems).toEqual([]);
  });
  it('says what is wrong and where, all at once', () => {
    const f = good();
    f.parts.push(
      { shape: 'sheild', x: 0, y: 0, width: 10, height: 10, color: 'back' },
      { shape: 'box', x: 0, y: 0, width: 900, colour: 'back' },
      { text: 'A', font: 'comic sans', x: 0, y: 0, width: 5, height: 5, color: 'orange' },
      { shape: 'path', d: 'M 0 0 Q 1 1 2 2', color: '#ffffff' },
    );
    const { template, problems } = readTemplate({ ...f, id: 'My First', extra: 1 });
    expect(template).toBeNull();
    const all = problems.join('\n');
    for (const part of [
      '"extra" is not known here',
      '"id" may hold small letters',
      'Part 3: "shape" cannot be "sheild". Did you mean "shield"?',
      'Part 4: "colour" is not known here. Did you mean "color"?',
      'Part 4: "height" is missing.',
      'Part 4: "width" is 900, and should be from 0 to 200.',
      'Part 5: "font" cannot be "comic sans"',
      'Part 5: "color" should be a colour',
      'Part 6: "d" should be a path',
    ])
      expect(all).toContain(part);
  });
  it('turns away files that are hostile, huge or something else', () => {
    for (const bad of [
      '',
      'hello',
      '[]',
      'null',
      '{}',
      '{"format":"truestroke-template","version":2}',
      `{"format":"truestroke-template","version":1,"parts":${'['.repeat(5000)}${']'.repeat(5000)}}`,
      'x'.repeat(500_000),
      JSON.stringify({ ...good(), parts: Array(1000).fill({ shape: 'page', color: 'back' }) }),
      JSON.stringify({ ...good(), parts: [{ shape: 'rays', x: 0, y: 0, count: 1e9, color: 'back' }] }),
      JSON.stringify({ ...good(), parts: [{ shape: 'constructor', color: 'back' }] }),
      JSON.stringify({ ...good(), parts: [{ shape: 'page', color: 'url(http://x)' }] }),
      JSON.stringify({ ...good(), name: 'A\u202eB' }),
      '{"format":"truestroke-template","version":1,"__proto__":{"x":1}}',
    ]) {
      const r = readTemplate(bad);
      expect(r.template).toBeNull();
      expect(r.problems.length).toBeGreaterThan(0);
      expect(r.problems.length).toBeLessThanOrEqual(40);
    }
    expect(({} as { x?: number }).x).toBeUndefined();
  });
  it('writes curves and reads the same ones back', () => {
    const p = linePath({ x: 10, y: 20 }, { x: 90, y: 40 }, 1),
      round = readPath('M 10 50 C 10 20 90 20 90 50 C 90 80 10 80 10 50 Z')!;
    expect(round).toHaveLength(1);
    expect(round[0]!.closed).toBe(true);
    expect(round[0]!.nodes).toHaveLength(2);
    expect(round[0]!.nodes.every((n) => !n.corner)).toBe(true);
    expect(writePath(round, (x, y) => [x, y])).toBe('M 10 50 C 10 20 90 20 90 50 C 90 80 10 80 10 50 Z');
    expect(readPath(writePath([p], (x, y) => [x, y]))![0]!.nodes.map((n) => [n.x, n.y])).toEqual(p.nodes.map((n) => [n.x, n.y]));
    expect(readPath('L 1 1')).toBeNull();
  });
  it('saves any page as a template that draws the same page', () => {
    for (const { template: t } of TEMPLATES) {
      const size = PAGE_SIZES.find((s) => s.kind === t!.kind)!,
        d = fromTemplate({ template: t!, size }, fontOf),
        { file, left } = toTemplate(d, { name: `Été ${t!.name}`, about: 'A copy', author: 'Ada' }),
        r = readTemplate(printTemplate(file));
      expect(r.problems).toEqual([]);
      expect(left).toBe(0);
      expect(r.template!.id).toBe(`ete-${t!.name.toLowerCase().replaceAll(' ', '-')}`);
      const again = fromTemplate({ template: r.template!, size }, fontOf),
        list = (q: typeof d) => q.layers.flatMap((l) => (l.type === 'vector' ? l.objects : []));
      expect(list(again)).toHaveLength(list(d).length);
      list(again).forEach((o, i) => {
        const was = list(d)[i]!,
          a = fullBounds(o)!,
          b = fullBounds(was)!;
        expect(o.color).toBe(was.color);
        expect(o.text?.value).toBe(was.text?.value);
        for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(a[k] - b[k])).toBeLessThan(size.width * 0.004);
      });
      expect(again.guide!.spots?.length ?? 0).toBe(d.guide!.spots?.length ?? 0);
    }
  });
});

describe('the small-size check', () => {
  const youtube = PAGE_SIZES[0],
    page = () => fromTemplate({ template: templateOf('one-idea'), size: youtube }, fontOf);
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
