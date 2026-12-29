import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GEOMETRY,
  DEFAULT_TONE,
  DEFAULT_EXTRACT,
  EXTRACT_MODES,
  addLayer,
  correctTone,
  countNodes,
  createDocument,
  detectPaper,
  exportSvg,
  extractDrawing,
  flatOf,
  pixelUnit,
  project,
  homography,
  fullQuad,
  refineDefaultsFor,
  refineDrawing,
  setObjectWidth,
  straightenScan,
  updateObjects,
  vectorLayer,
} from '@truestroke/core';
import type { ExtractMode, ExtractParams, Point, VectorLayer, VectorObject } from '@truestroke/core';
import { packProject, unpackProject } from '@truestroke/project-format';
import { DRAWINGS } from '../../scripts/lib/drawings';
import type { Rendered } from '../../scripts/lib/render';
import { renderDrawing } from '../../scripts/lib/render';

/** These drawings are synthetic: a program drew them with a trembling "hand" on simulated paper. */
const params = (mode: Exclude<ExtractMode, 'custom'>, more: Partial<ExtractParams> = {}): ExtractParams => ({
  ...DEFAULT_EXTRACT,
  mode,
  strategy: 'centerline',
  color: '#111111',
  ...EXTRACT_MODES[mode],
  ...more,
});
const get = (n: string, size = 900) =>
  renderDrawing(
    DRAWINGS.find((d) => d.id.startsWith(n))!,
    size,
  );

function run(r: Rendered, mode: Exclude<ExtractMode, 'custom'>, more: Partial<ExtractParams> = {}) {
  const quad = r.quad ? (detectPaper(r.image)?.quad ?? null) : null;
  const scan = correctTone(straightenScan(r.image, { ...DEFAULT_GEOMETRY, quad }, 4000), DEFAULT_TONE);
  const ex = extractDrawing(scan, params(mode, more));
  const p = refineDefaultsFor(scan.width, scan.height);
  return { quad, scan, ex, p, refined: refineDrawing(ex.objects, ex.gaps, p, pixelUnit(scan.width, scan.height)) };
}

const dots = (objects: VectorObject[]) =>
  objects.flatMap((o) =>
    o.paths.flatMap((q) => {
      const f = flatOf(q),
        out: Point[] = [];
      for (let i = 0; i + 3 < f.length; i += 3) {
        const n = Math.max(1, Math.ceil(Math.hypot(f[i + 3]! - f[i]!, f[i + 4]! - f[i + 1]!) / 2));
        for (let k = 0; k < n; k++) out.push({ x: f[i]! + ((f[i + 3]! - f[i]!) * k) / n, y: f[i + 1]! + ((f[i + 4]! - f[i + 1]!) * k) / n });
      }
      return out;
    }),
  );
function near(list: Point[], reach: number) {
  const g = new Map<string, Point[]>();
  for (const p of list) {
    const k = `${Math.floor(p.x / reach)},${Math.floor(p.y / reach)}`;
    (g.get(k) ?? g.set(k, []).get(k)!).push(p);
  }
  return (q: Point) => {
    const x = Math.floor(q.x / reach),
      y = Math.floor(q.y / reach);
    for (let j = y - 1; j <= y + 1; j++)
      for (let i = x - 1; i <= x + 1; i++) for (const p of g.get(`${i},${j}`) ?? []) if (Math.hypot(p.x - q.x, p.y - q.y) <= reach) return true;
    return false;
  };
}
/** Share of the drawn lines that were found, and share of found lines that were drawn. */
function score(r: Rendered, objects: VectorObject[], reach = 4) {
  const truth = r.truth.filter((t) => !t.fill).flatMap((t) => t.points.filter((_, i) => i % 2 === 0)),
    found = dots(objects.filter((o) => o.kind === 'stroke'));
  const hitF = near(found, reach),
    hitT = near(
      r.truth.flatMap((t) => t.points),
      reach,
    );
  return { recall: truth.filter(hitF).length / truth.length, precision: found.filter(hitT).length / found.length };
}

describe('photo to editable strokes', () => {
  it.each([
    ['01', 'pencil'],
    ['02', 'ink'],
    ['03', 'pencil'],
    ['05', 'technical'],
    ['06', 'ink'],
    ['09', 'pencil'],
    ['11', 'ink'],
  ] as const)('finds the lines of drawing %s', (id, mode) => {
    const r = get(id),
      { refined } = run(r, mode),
      s = score(r, refined.objects);
    expect(s.recall).toBeGreaterThan(0.93);
    expect(s.precision).toBeGreaterThan(0.93);
  });
  it('corrects an angled photograph and still finds the drawing', () => {
    const r = get('10'),
      { quad, scan, refined } = run(r, 'pencil');
    expect(quad).not.toBeNull();
    quad!.forEach((p, i) => expect(Math.hypot(p.x - r.quad![i]!.x, p.y - r.quad![i]!.y)).toBeLessThan(35));
    // Carry the truth through the same correction before comparing.
    const h = homography(quad!, fullQuad(scan.width, scan.height)),
      q = homography(fullQuad(r.page, r.page), r.quad!);
    const truth = r.truth.map((t) => ({ ...t, points: t.points.map((p) => project(h, project(q, p))) }));
    const s = score({ ...r, truth }, refined.objects, 5);
    expect(s.recall).toBeGreaterThan(0.9);
    expect(s.precision).toBeGreaterThan(0.9);
  });
  it('closes accidental gaps and respects intentional ones', () => {
    const accidental = run(get('08'), 'ink'),
      intentional = run(get('07'), 'ink');
    expect(accidental.ex.objects.length).toBe(5);
    expect(accidental.refined.gapsJoined).toBeGreaterThanOrEqual(2);
    expect(intentional.refined.gapsJoined).toBe(0);
    const off = refineDrawing(accidental.ex.objects, accidental.ex.gaps, { ...accidental.p, gaps: false }, 0.6);
    expect(off.gapsJoined).toBe(0);
    expect(off.objects).toHaveLength(5);
  });
  it('turns filled areas into shapes and keeps line-weight changes', () => {
    const fish = run(get('04'), 'ink').ex;
    expect(fish.stats.shapes).toBeGreaterThanOrEqual(3);
    const w = run(get('11'), 'ink').refined.objects.flatMap((o) => o.paths.flatMap((p) => p.nodes.map((n) => n.w)));
    expect(Math.max(...w) / Math.min(...w)).toBeGreaterThan(3);
  });
  it('modes and strategies really differ', () => {
    const r = get('12'),
      a = run(r, 'fine').ex,
      b = run(r, 'rough').ex;
    expect(a.objects.length).not.toBe(b.objects.length);
    const o = run(get('02'), 'ink', { strategy: 'outline' }).ex;
    expect(o.stats.strokes).toBe(0);
    expect(o.stats.shapes).toBeGreaterThan(5);
    expect(o.objects.some((q) => q.paths.length > 1)).toBe(true);
  });
  it('refined drawings need far fewer points than the trace', () => {
    const { ex, refined } = run(get('09'), 'pencil');
    expect(countNodes(refined.objects)).toBeLessThan(countNodes(ex.objects) * 0.5);
  });
  it('blank paper gives no strokes, not an error', () => {
    const blank = renderDrawing({ ...DRAWINGS[0]!, lines: [] }, 500);
    expect(run(blank, 'pencil').ex.objects).toHaveLength(0);
  });
});

describe('import to export', () => {
  it('edits a stroke, saves the project, reopens it and exports the edit', async () => {
    const { scan, refined } = run(get('02', 600), 'ink');
    let doc = addLayer(createDocument('Face', scan.width, scan.height), vectorLayer('Refined Drawing', { role: 'refined', objects: refined.objects }));
    const id = refined.objects[0]!.id;
    doc = updateObjects(doc, new Set([id]), (o) => ({ ...setObjectWidth(o, 11), color: '#cc3300', edited: true }));
    const back = (await unpackProject(await packProject({ document: doc, assets: [] }))).document;
    expect((back.layers[1] as VectorLayer).objects.find((o) => o.id === id)).toMatchObject({ color: '#cc3300', edited: true });
    const svg = exportSvg(back, back.layers, {
      background: null,
      variableWidth: 'centerline',
      layered: false,
      region: { x: 0, y: 0, width: back.width, height: back.height },
      scale: 1,
    });
    expect(svg).toContain('#cc3300');
    expect(svg.match(/<path /g)!.length).toBe(refined.objects.length);
    expect(svg).toMatch(/C[\d.-]+ /);
    expect(svg).not.toContain('<image');
  });
});
