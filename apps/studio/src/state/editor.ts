import { create } from 'zustand';
import type { FillStyle, History, Layer, TrueStrokeDocument, VectorLayer, VectorObject } from '@truestroke/core';
import {
  amend,
  commit,
  createHistory,
  createId,
  fillStyle,
  findLayer,
  layerByRole,
  pickableObjects,
  redo,
  seal,
  undo,
  updateLayer,
  updateObjects,
  vectorLayer,
  addLayer,
} from '@truestroke/core';

export type Stage = 'scan' | 'lines' | 'refine' | 'draw';
export type Tool =
  'select' | 'lasso' | 'node' | 'pencil' | 'pen' | 'brush' | 'eraser' | 'path' | 'line' | 'rect' | 'ellipse' | 'picker' | 'fill' | 'hand' | 'zoom';
export type SourceName = 'original' | 'prepared' | 'extracted' | 'refined';
export type CompareMode = 'off' | 'slider' | 'side' | 'moved';
export interface NodeRef {
  path: number;
  node: number;
}

export interface ToolSettings {
  color: string;
  pencil: number;
  pen: number;
  brush: number;
  eraser: number;
  opacity: number;
  steady: number;
  /** What the bucket pours. */
  paint: FillStyle & { color: string };
  /** Widest gap in a line that still holds colour in, in document pixels; null follows the drawing's size. */
  gap: number | null;
  /** The bucket fills areas, or picks one up to change it. */
  pour: boolean;
}

export interface ViewState {
  reference: 'off' | 'blue' | 'photo';
  referenceOpacity: number;
  grid: boolean;
  compare: CompareMode;
  left: SourceName;
  right: SourceName;
  split: number;
  /** In the Scan step: the untouched photo with its corner handles, or the corrected page. */
  scanView: 'photo' | 'page';
  panel: boolean;
  layers: boolean;
}

export interface Busy {
  label: string;
  fraction: number;
  cancel: (() => void) | null;
}

interface EditorState {
  history: History<TrueStrokeDocument> | null;
  createdAt: number;
  saved: 'saved' | 'saving' | 'unsaved' | 'failed';
  stage: Stage;
  tool: Tool;
  tools: ToolSettings;
  selection: ReadonlySet<string>;
  nodes: NodeRef[];
  view: ViewState;
  busy: Busy | null;
  /** Reduced live picture while scan sliders move. */
  preview: ImageBitmap | null;
  /** Objects as they look during a drag, before the change is committed. */
  live: ReadonlyMap<string, VectorObject> | null;
  engineMs: number;
}

const VIEW: ViewState = {
  reference: 'blue',
  referenceOpacity: 0.5,
  grid: false,
  compare: 'off',
  left: 'original',
  right: 'refined',
  split: 0.5,
  scanView: 'photo',
  panel: true,
  layers: true,
};
const TOOLS: ToolSettings = {
  color: '#1c1b1a',
  pencil: 2.5,
  pen: 4,
  brush: 12,
  eraser: 24,
  opacity: 1,
  steady: 45,
  paint: fillStyle('gold'),
  gap: null,
  pour: true,
};

export const useEditor = create<EditorState>(() => ({
  history: null,
  createdAt: 0,
  saved: 'saved',
  stage: 'draw',
  tool: 'select',
  tools: TOOLS,
  selection: new Set(),
  nodes: [],
  view: VIEW,
  busy: null,
  preview: null,
  live: null,
  engineMs: 0,
}));

const get = useEditor.getState,
  set = useEditor.setState;
export const currentDoc = (): TrueStrokeDocument | null => get().history?.present ?? null;
export const useDoc = (): TrueStrokeDocument => useEditor((s) => s.history!.present);

export function openDocument(doc: TrueStrokeDocument, createdAt: number, saved: EditorState['saved'], stage: Stage): void {
  get().preview?.close();
  set({
    history: createHistory(doc),
    createdAt,
    saved,
    stage,
    tool: stage === 'draw' && !doc.scan ? 'pen' : 'select',
    selection: new Set(),
    nodes: [],
    busy: null,
    preview: null,
    live: null,
    view: { ...VIEW, panel: get().view.panel, layers: get().view.layers },
  });
}
export function closeDocument(): void {
  get().preview?.close();
  set({ history: null, busy: null, preview: null, live: null, selection: new Set() });
}

/** Records one undoable step. Steps sharing a `mergeKey` in a row become one. */
export function change(label: string, fn: (d: TrueStrokeDocument) => TrueStrokeDocument, mergeKey: string | null = null): void {
  const h = get().history;
  if (!h) return;
  const next = commit(h, fn(h.present), label, mergeKey);
  if (next !== h) set({ history: next, saved: 'unsaved' });
}
/** Updates the document without adding a step; used for engine results that belong to the last step. */
export function patch(fn: (d: TrueStrokeDocument) => TrueStrokeDocument): void {
  const h = get().history;
  if (h) set({ history: amend(h, fn(h.present)), saved: 'unsaved' });
}
export function endMerge(): void {
  const h = get().history;
  if (h) set({ history: seal(h) });
}

function step(fn: typeof undo): void {
  const h = get().history;
  if (!h) return;
  const next = fn(h);
  if (next === h) return;
  const alive = new Set(pickableObjects(next.present).map((o) => o.id));
  set({ history: next, saved: 'unsaved', live: null, nodes: [], selection: new Set([...get().selection].filter((id) => alive.has(id))) });
}
export const undoStep = (): void => step(undo);
export const redoStep = (): void => step(redo);

export const setView = (p: Partial<ViewState>): void => set({ view: { ...get().view, ...p } });
export const setTools = (p: Partial<ToolSettings>): void => set({ tools: { ...get().tools, ...p } });
export function setTool(tool: Tool): void {
  set({
    tool,
    nodes: [],
    live: null,
    ...(tool === 'select' || tool === 'node' || tool === 'lasso' || tool === 'hand' || tool === 'zoom' ? {} : { selection: new Set<string>() }),
  });
}
export const select = (ids: Iterable<string>): void => set({ selection: new Set(ids), nodes: [] });

/** The layer new strokes go to. Falls back to a fresh one when the active layer cannot take them. */
export function drawingLayer(d: TrueStrokeDocument): { doc: TrueStrokeDocument; layer: Layer } {
  const active = findLayer(d, d.activeLayer);
  if (active && active.visible && !active.locked && active.role !== 'original' && active.role !== 'extracted' && active.role !== 'colour')
    return { doc: d, layer: active };
  const edits = layerByRole(d, 'edits');
  if (edits && edits.visible && !edits.locked) return { doc: { ...d, activeLayer: edits.id }, layer: edits };
  const layer = vectorLayer('Drawing');
  return { doc: addLayer(d, layer), layer };
}

export function addStroke(o: VectorObject, label: string): void {
  change(label, (d) => {
    const { doc, layer } = drawingLayer(d);
    return updateLayer(doc, layer.id, (l) => (l.type === 'vector' ? { ...l, objects: [...l.objects, o] } : { ...l, marks: [...l.marks, o] }));
  });
}

export function selectedObjects(): VectorObject[] {
  const { history, selection } = get();
  return history ? pickableObjects(history.present).filter((o) => selection.has(o.id)) : [];
}

export function editSelected(label: string, fn: (o: VectorObject) => VectorObject | null, mergeKey: string | null = null): void {
  change(label, (d) => updateObjects(d, get().selection, fn), mergeKey);
}
export function deleteSelected(): void {
  if (get().selection.size) {
    editSelected(get().selection.size > 1 ? 'Delete strokes' : 'Delete stroke', () => null);
    select([]);
  }
}
export function duplicateSelected(): void {
  const copies: string[] = [];
  change('Duplicate', (d) =>
    updateObjects(d, get().selection, (o) => {
      const { sources: _s, ...rest } = o;
      const m = 12,
        id = createId('s');
      copies.push(id);
      return [
        o,
        {
          ...rest,
          id,
          edited: true,
          raw: o.raw?.map((r) => ({ ...r, points: r.points.map((v, i) => (i % 3 === 2 ? v : v + m)) })) ?? [],
          paths: o.paths.map((p) => ({ ...p, nodes: p.nodes.map((n) => ({ ...n, x: n.x + m, y: n.y + m })) })),
        },
      ];
    }),
  );
  if (copies.length) select(copies);
}
/** What can be selected right now: seen, unlocked, and on a layer that is too. */
export const selectable = (d: TrueStrokeDocument): VectorObject[] => pickableObjects(d).filter((o) => !o.locked && o.visible);

/** Selects everything, or everything drawn in one colour. */
export function selectAll(color?: string): void {
  const d = currentDoc();
  if (d) {
    select(
      selectable(d)
        .filter((o) => !color || (o.color === color && !o.fill))
        .map((o) => o.id),
    );
    if (!['select', 'lasso', 'node'].includes(get().tool)) set({ tool: 'select' });
  }
}

export const objectsOfRole = (d: TrueStrokeDocument, role: 'extracted' | 'refined'): VectorObject[] =>
  (layerByRole(d, role) as VectorLayer | undefined)?.objects ?? [];
