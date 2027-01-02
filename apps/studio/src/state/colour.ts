import type { FillStyle, LightState, Regions, TrueStrokeDocument, VectorLayer, VectorObject } from '@truestroke/core';
import {
  defaultLight,
  findRegions,
  tidyRegions,
  fillStyle,
  layerByRole,
  lineEnds,
  pixelUnit,
  regionAt,
  regionCover,
  regionObject,
  shapeArea,
  distanceToObject,
  updateLayer,
  updateObjects,
  vectorLayer,
} from '@truestroke/core';
import { drawLayer, drawObject } from '../canvas/compose';
import { paintEngine } from '../engine/client';
import { useApp } from './app';
import { hasPieces, pickPieces, recolourPicked } from './pieces';
import { change, currentDoc, editSelected, endMerge, select, setTools, useEditor } from './editor';

export type Paint = FillStyle & { color: string };
export const FIRST_PAINT: Paint = fillStyle('glossy');

const get = useEditor.getState,
  set = useEditor.setState;
/** Longest side of the picture in which areas are looked for. */
const SIDE = 1600;

export const colourLayer = (d: TrueStrokeDocument): VectorLayer | undefined => layerByRole(d, 'colour') as VectorLayer | undefined;
export const gapFor = (d: TrueStrokeDocument): number => get().tools.gap ?? Math.round(24 * pixelUnit(d.width, d.height));

/** The layers whose lines hold the colour in. */
const lineLayers = (d: TrueStrokeDocument) => d.layers.filter((l) => l.visible && l.role !== 'colour' && (l.type === 'vector' || !l.role));

let known: { parts: unknown[]; map: Promise<Regions>; whole: () => Promise<Regions> } | null = null;

/** The areas of the drawing as it is now. Worked out once and kept until a line or the gap setting changes. */
export function areas(d: TrueStrokeDocument): { map: Promise<Regions>; whole: () => Promise<Regions>; k: number } {
  const k = Math.min(1, SIDE / Math.max(d.width, d.height)),
    lines = lineLayers(d),
    gap = gapFor(d),
    parts = [d.width, d.height, gap, ...lines.map((l) => (l.type === 'vector' ? l.objects : l.marks)), ...lines.map((l) => l.id)];
  if (known && known.parts.length === parts.length && known.parts.every((p, i) => p === parts[i])) return { map: known.map, whole: known.whole, k };
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(d.width * k));
  c.height = Math.max(1, Math.round(d.height * k));
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.scale(k, k);
  for (const l of lines)
    if (l.type === 'vector') for (const o of l.objects) if (o.visible && !o.fill && !o.picture) drawObject(g, o, 1 / Math.max(0.05, o.opacity), '#000000');
  for (const l of lines) if (l.type === 'raster') drawLayer(g, { ...l, opacity: 1 }, d);
  const px = g.getImageData(0, 0, c.width, c.height).data,
    ink = new Uint8Array(c.width * c.height);
  for (let i = 0; i < ink.length; i++) ink[i] = px[i * 4 + 3]!;
  const ends = lineEnds(
      lines.flatMap((l) => (l.type === 'vector' ? l.objects.filter((o) => !o.fill && !o.picture) : [])),
      k,
    ),
    job = { ink, width: c.width, height: c.height, ends, gap: gap * k };
  // Without a worker (it can run out of memory on small phones) the page does it itself.
  const find = (wide: number) =>
      paintEngine.run('areas', { ...job, gap: job.gap * wide }).catch(() => findRegions(ink, c.width, c.height, ends, job.gap * wide)),
    map = find(1);
  let all: Promise<Regions> | null = null;
  // For colouring everything at once: open shapes such as a body without feet closed as well, shading taken together.
  const whole = () => (all ??= Promise.all([map, find(3.3)]).then(([r, wide]) => tidyRegions(r, wide)));
  known = { parts, map, whole };
  return { map, whole, k };
}

/**
 * The topmost shape with paint under a point: a coloured area, a part of a template or a letter. `solid` looks past
 * faint parts, such as rays over a background.
 */
export function fillAt(d: TrueStrokeDocument, p: { x: number; y: number }, solid = false): VectorObject | null {
  for (let n = d.layers.length - 1; n >= 0; n--) {
    const l = d.layers[n]!;
    if (l.type !== 'vector' || !l.visible || l.locked || l.role === 'extracted') continue;
    for (let i = l.objects.length - 1; i >= 0; i--) {
      const o = l.objects[i]!;
      if (o.visible && o.fill && !(solid && o.opacity < 0.5) && distanceToObject(o, p) === 0) return o;
    }
  }
  return null;
}

function withColourLayer(d: TrueStrokeDocument): { doc: TrueStrokeDocument; layer: VectorLayer } {
  const have = colourLayer(d),
    light = d.light ?? defaultLight(d.width, d.height);
  if (have) return { doc: { ...d, light }, layer: have };
  // Right under the first line layer, so that every line stays on top.
  const layer = vectorLayer('Colour', { role: 'colour' }),
    at = d.layers.findIndex((l) => l.type === 'vector'),
    layers = d.layers.slice();
  layers.splice(at < 0 ? layers.length : at, 0, layer);
  return { doc: { ...d, light, layers }, layer };
}
const add = (d: TrueStrokeDocument, objects: VectorObject[]): TrueStrokeDocument => {
  const { doc, layer } = withColourLayer(d);
  return updateLayer(doc, layer.id, (l) => (l.type === 'vector' ? { ...l, objects: [...l.objects, ...objects] } : l));
};
const dress = ({ color, ...fill }: Paint) => ({ color, fill });

/** White paper cut to the outside of a line drawing, so that it does not vanish on a busy page. */
export async function paperBehind(objects: VectorObject[], page: { width: number; height: number }): Promise<VectorObject[]> {
  const k = Math.min(1, 1000 / Math.max(page.width, page.height)),
    c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(page.width * k));
  c.height = Math.max(1, Math.round(page.height * k));
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.scale(k, k);
  for (const o of objects) drawObject(g, o, 1 / Math.max(0.05, o.opacity), '#000000');
  const px = g.getImageData(0, 0, c.width, c.height).data,
    ink = Uint8Array.from({ length: c.width * c.height }, (_, i) => px[i * 4 + 3]!),
    gap = 24 * pixelUnit(page.width, page.height) * k,
    ends = lineEnds(objects, k),
    r = await paintEngine.run('areas', { ink, width: c.width, height: c.height, ends, gap }).catch(() => findRegions(ink, c.width, c.height, ends, gap)),
    out: VectorObject[] = [];
  for (let id = 1; id < r.size.length; id++) {
    if (r.size[id]! < 12 || r.open.has(id)) continue;
    const o = regionObject(r, id, 1 / k, { color: '#ffffff', fill: { ...dress(fillStyle('flat')).fill, raise: 0, shine: 0 } });
    if (o) out.push(o);
  }
  return out;
}

/** Pours the current paint into the area under a point. */
export async function pourAt(p: { x: number; y: number }): Promise<void> {
  const start = currentDoc();
  if (!start || p.x < 0 || p.y < 0 || p.x >= start.width || p.y >= start.height) return;
  // The paint of this moment: by the time the areas are known, another may be picked.
  const look = dress(get().tools.paint),
    { map, k } = areas(start),
    r = await map,
    d = currentDoc(),
    id = regionAt(r, p.x * k, p.y * k);
  if (!d || d.id !== start.id) return;
  const under = fillAt(d, p, true) ?? fillAt(d, p);
  // Letters and the parts of a template take paint as a whole, unless the artist's own lines close off an area on top.
  if (under?.group && hasPieces(d)) {
    // Traced artwork: the letter, word or colour under the tap takes the new colour and keeps its shades.
    pickPieces(d, under);
    recolourPicked(look.color);
    endMerge();
    select([]);
    return;
  }
  if (under && under.origin !== 'fill' && (under.text || !id || r.open.has(id))) {
    change('Repaint', (q) => updateObjects(q, new Set([under.id]), (o) => ({ ...o, ...look })));
    return;
  }
  if (!id) return;
  const size = regionCover(r, id) / (k * k),
    layer = colourLayer(d);
  if (layer && (!layer.visible || layer.locked)) {
    useApp.getState().toast('The Colour layer is hidden or locked. Show and unlock it under Layers first.');
    return;
  }
  // The same area as before takes the new paint; where a line now divides it, the new part lies on top.
  if (under?.origin === 'fill' && Math.abs(shapeArea(under) - size) < size * 0.12) {
    change('Repaint area', (q) => updateObjects(q, new Set([under.id]), (o) => ({ ...o, ...look })));
    return;
  }
  const o = regionObject(r, id, 1 / k, look);
  if (!o) return;
  change('Colour area', (q) => add(q, [o]));
  if (r.open.has(id) && r.size.length > 2) useApp.getState().toast('That is the background. If you meant an area inside, undo and raise “Close gaps up to”.');
}

/** Colours every area that has no colour yet; the background is left alone. */
export async function pourAll(): Promise<void> {
  const start = currentDoc();
  if (!start) return;
  const look = dress(get().tools.paint),
    { map, k } = areas(start),
    r = await map,
    d = currentDoc();
  if (!d || d.id !== start.id) return;
  const taken = new Uint8Array(r.size.length),
    inside = new Map<number, number>();
  // A point well inside each area tells whether it is coloured already.
  for (let y = 2; y < r.height; y += 5)
    for (let x = 2; x < r.width; x += 5) {
      const id = r.label[y * r.width + x]!;
      if (!inside.has(id) || (x * 7 + y * 13) % 11 === 0) inside.set(id, y * r.width + x);
    }
  for (const [id, i] of inside) if (fillAt(d, { x: ((i % r.width) + 0.5) / k, y: (Math.floor(i / r.width) + 0.5) / k })?.origin === 'fill') taken[id] = 1;
  const made: VectorObject[] = [];
  for (let id = 1; id < r.size.length; id++) {
    if (r.size[id]! < 40 || taken[id] || r.open.has(id)) continue;
    const o = regionObject(r, id, 1 / k, look);
    if (o) made.push(o);
  }
  if (made.length) change('Colour every area', (q) => add(q, made));
  useApp
    .getState()
    .toast(
      made.length
        ? `Coloured ${made.length} ${made.length === 1 ? 'area' : 'areas'}.`
        : 'Every closed area has colour. Tap outside the drawing to colour the background.',
    );
}

export function clearColour(): void {
  change('Clear all colour', (d) => {
    const l = colourLayer(d);
    return l?.objects.length ? updateLayer(d, l.id, (q) => (q.type === 'vector' ? { ...q, objects: [] } : q)) : d;
  });
  select([]);
}

/** Picks up a coloured area to change it. */
export function takeAt(p: { x: number; y: number }): void {
  const d = currentDoc(),
    o = d && fillAt(d, p);
  if (d && o?.group && hasPieces(d)) pickPieces(d, o);
  else select(o ? [o.id] : []);
  if (o?.fill) setTools({ paint: { ...o.fill, color: o.color } });
  else useApp.getState().toast('Nothing is coloured there yet. Choose “Fill” and tap it.');
}

/** New settings for the paint: for the next area, or for the ones picked up. */
export function setPaint(p: Partial<Paint>, key = 'paint'): void {
  const { tools, tool, selection } = get(),
    paint = { ...tools.paint, ...p };
  setTools({ paint });
  if (selection.size && !(tool === 'fill' && tools.pour))
    editSelected('Change colour', (o) => (o.fill ? { ...o, ...dress({ ...o.fill, color: o.color, ...p }) } : o), key);
}

export const setLight = (p: Partial<LightState>, label = 'Move the light', key = 'light'): void =>
  change(label, (d) => ({ ...d, light: { ...(d.light ?? defaultLight(d.width, d.height)), ...p } }), key);

export function setPour(pour: boolean): void {
  setTools({ pour });
  set({ selection: new Set() });
  endMerge();
}
/** The paint of a coloured area, first colour included. */
export const paintOf = (o: VectorObject | undefined): Paint | null => (o?.fill ? { ...o.fill, color: o.color } : null);
