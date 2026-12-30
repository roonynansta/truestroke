import { createId } from '../math';
import type { Rect } from '../types';
import type { ExtractParams, ExtractStats } from '../extract/extract';
import type { ScanGeometry, ToneParams } from '../image/prepare';
import type { GapCandidate } from '../stroke/gaps';
import type { RefineMetrics, RefineParams } from '../stroke/refine';
import type { VectorObject } from '../vector/object';
import type { LightState } from '../fill/style';
import type { LayerEdge } from '../vector/trim';

export type LayerRole = 'original' | 'prepared' | 'extracted' | 'refined' | 'edits' | 'colour' | 'backdrop';

interface LayerBase {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** 0..1 */
  opacity: number;
  /** Set on the layers the workflow manages; plain layers have none. */
  role?: LayerRole;
}

export interface VectorLayer extends LayerBase {
  type: 'vector';
  objects: VectorObject[];
  /** One edge around everything on the layer together, like a sticker's. */
  edge?: LayerEdge;
}

export interface RasterLayer extends LayerBase {
  type: 'raster';
  /** Key into the project's stored images; null for an empty paint layer. */
  asset: string | null;
  /** Paint and eraser marks applied on top, in order. The image itself is never changed. */
  marks: VectorObject[];
}

export type Layer = VectorLayer | RasterLayer;

export interface ScanState {
  /** The upload, byte for byte. */
  originalAsset: string;
  originalName: string;
  originalWidth: number;
  originalHeight: number;
  /** Colour of what the art was drawn on: white for paper, darker for a board or a logo's backdrop. */
  ground: string;
  /** The photo after crop and perspective only, in canvas space. */
  straightAsset: string | null;
  preparedAsset: string | null;
  geometry: ScanGeometry;
  tone: ToneParams;
  extract: ExtractParams;
  refine: RefineParams;
  gaps: GapCandidate[];
  stats: ExtractStats | null;
  metrics: RefineMetrics | null;
  gapsJoined: number;
  /** What the current lines were made from; a mismatch means they are out of date. */
  extractKey: string | null;
  refineKey: string | null;
}

export interface PageGuide {
  /** `thumbnail` marks the corner that a video's running time covers; `icon` the corners that get rounded off. */
  kind: 'thumbnail' | 'icon' | 'picture' | 'logo';
  /** Where the artist's own drawings go. Each is gone once something is placed there. */
  spots?: Rect[];
}

export interface LogoState {
  theme: string;
  /** Times the drawn thickness. */
  lines: number;
  /** The scan's `refineKey` when the lines were thickened; newer lines have their drawn thickness again. */
  refineKey: string | null;
}

export interface TrueStrokeDocument {
  id: string;
  name: string;
  width: number;
  height: number;
  /** CSS hex colour, or 'transparent'. */
  background: string;
  /** Bottom to top. */
  layers: Layer[];
  activeLayer: string;
  scan: ScanState | null;
  /** The lamp that shades coloured areas. Missing until something is coloured. */
  light?: LightState;
  /** The colour set the whole logo was last given, and what the lines were made of and thickened by at the time. */
  look?: LogoState;
  /** What the page is for: shows what to keep clear, on screen only. */
  guide?: PageGuide;
}

export function vectorLayer(name: string, init: Partial<VectorLayer> = {}): VectorLayer {
  return { id: createId('l'), type: 'vector', name, visible: true, locked: false, opacity: 1, objects: [], ...init };
}

export function rasterLayer(name: string, init: Partial<RasterLayer> = {}): RasterLayer {
  return { id: createId('l'), type: 'raster', name, visible: true, locked: false, opacity: 1, asset: null, marks: [], ...init };
}

export function createDocument(name: string, width: number, height: number, background = '#ffffff'): TrueStrokeDocument {
  const layer = vectorLayer('Layer 1');
  return { id: createId('p'), name, width, height, background, layers: [layer], activeLayer: layer.id, scan: null };
}

export const findLayer = (d: TrueStrokeDocument, id: string): Layer | undefined => d.layers.find((l) => l.id === id);
export const layerByRole = (d: TrueStrokeDocument, role: LayerRole): Layer | undefined => d.layers.find((l) => l.role === role);

export function updateLayer(d: TrueStrokeDocument, id: string, change: (l: Layer) => Layer): TrueStrokeDocument {
  return { ...d, layers: d.layers.map((l) => (l.id === id ? change(l) : l)) };
}

export function addLayer(d: TrueStrokeDocument, layer: Layer, above?: string): TrueStrokeDocument {
  const at = above ? d.layers.findIndex((l) => l.id === above) + 1 : d.layers.length;
  const layers = d.layers.slice();
  layers.splice(at || d.layers.length, 0, layer);
  return { ...d, layers, activeLayer: layer.id };
}

/** The original photograph is protected: it can be hidden or faded, never removed. */
export const canRemoveLayer = (d: TrueStrokeDocument, l: Layer): boolean => l.role !== 'original' && d.layers.length > 1;

export function removeLayer(d: TrueStrokeDocument, id: string): TrueStrokeDocument {
  const i = d.layers.findIndex((l) => l.id === id);
  if (i < 0 || !canRemoveLayer(d, d.layers[i]!)) return d;
  const layers = d.layers.filter((l) => l.id !== id);
  return { ...d, layers, activeLayer: d.activeLayer === id ? layers[Math.min(i, layers.length - 1)]!.id : d.activeLayer };
}

export function duplicateLayer(d: TrueStrokeDocument, id: string): TrueStrokeDocument {
  const src = findLayer(d, id);
  if (!src) return d;
  const { role: _role, ...rest } = src;
  const base = { ...rest, id: createId('l'), name: `${src.name} copy`, locked: false };
  const copy: Layer = base.type === 'vector' ? { ...base, objects: base.objects.map((o) => ({ ...o, id: createId('s'), sources: [] })) } : base;
  return addLayer(d, copy, id);
}

/** Moves a layer to index `to`, counted from the bottom. */
export function moveLayer(d: TrueStrokeDocument, id: string, to: number): TrueStrokeDocument {
  const from = d.layers.findIndex((l) => l.id === id);
  const target = Math.max(0, Math.min(d.layers.length - 1, to));
  if (from < 0 || from === target) return d;
  const layers = d.layers.slice();
  layers.splice(target, 0, layers.splice(from, 1)[0]!);
  return { ...d, layers };
}

export function updateObjects(
  d: TrueStrokeDocument,
  ids: ReadonlySet<string>,
  change: (o: VectorObject) => VectorObject | VectorObject[] | null,
): TrueStrokeDocument {
  let touched = false;
  const layers = d.layers.map((l) => {
    if (l.type !== 'vector' || !l.objects.some((o) => ids.has(o.id))) return l;
    touched = true;
    return { ...l, objects: l.objects.flatMap((o) => (ids.has(o.id) ? (change(o) ?? []) : [o])) };
  });
  return touched ? { ...d, layers } : d;
}

/** Every object the artist can currently pick: on visible, unlocked vector layers. */
export function pickableObjects(d: TrueStrokeDocument): VectorObject[] {
  return d.layers.flatMap((l) => (l.type === 'vector' && l.visible && !l.locked ? l.objects : []));
}

/** What blank paper looks like in the prepared scan. */
export function paperOf(s: Pick<ScanState, 'tone' | 'ground'>): string {
  const { shadows, background, whiteBalance } = s.tone;
  return shadows || background || whiteBalance ? (s.tone.invert ? '#000000' : '#ffffff') : s.ground;
}

export function assetsOf(d: TrueStrokeDocument): string[] {
  const ids = d.layers.flatMap((l) => (l.type === 'raster' ? (l.asset ? [l.asset] : []) : l.objects.flatMap((o) => (o.picture ? [o.picture.asset] : []))));
  if (d.scan) for (const a of [d.scan.originalAsset, d.scan.straightAsset, d.scan.preparedAsset]) if (a) ids.push(a);
  return [...new Set(ids)];
}
