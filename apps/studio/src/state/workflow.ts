import type {
  ExtractMode,
  ExtractParams,
  RasterLayer,
  RefineParams,
  ScanGeometry,
  ScanState,
  ToneParams,
  TrueStrokeDocument,
  VectorLayer,
  VectorObject,
} from '@truestroke/core';
import {
  artworkRefineDefaults,
  DEFAULT_EXTRACT,
  DEFAULT_GEOMETRY,
  DEFAULT_TONE,
  EXTRACT_MODES,
  NEUTRAL_TONE,
  createId,
  layerByRole,
  pixelUnit,
  rasterLayer,
  refineDefaultsFor,
  refineObject,
  updateLayer,
  updateObjects,
  vectorLayer,
} from '@truestroke/core';
import { Cancelled, engine, EngineError, previewEngine, Superseded } from '../engine/client';
import { assetBlob, loadBitmap, putAsset } from './assets';
import { useApp } from './app';
import type { Stage } from './editor';
import { change, currentDoc, endMerge, objectsOfRole, openDocument, patch, setView, useEditor } from './editor';
import { composeScan } from '../canvas/compose';

const MAX_FILE = 80e6;
/** Decoded photos above this are reduced once, on opening. */
const MAX_PIXELS = 26e6;
const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/bmp', 'image/x-ms-bmp'];

const say = useApp.getState().toast;
const set = useEditor.setState,
  get = useEditor.getState;

/** Runs an engine job with visible, real progress and a working cancel button. */
async function working<T>(label: string, job: (progress: (stage: string, fraction: number) => void) => Promise<T>, onCancel?: () => void): Promise<T | null> {
  const busy = { label, fraction: 0, cancel: () => engine.cancel() };
  set({ busy });
  try {
    const out = await job((stage, fraction) => set({ busy: { ...busy, label: stage, fraction } }));
    set({ busy: null, engineMs: engine.lastMs });
    return out;
  } catch (e) {
    if (!(e instanceof Superseded)) set({ busy: null });
    if (e instanceof Superseded) return null;
    if (e instanceof Cancelled) {
      onCancel?.();
      say('Stopped. Nothing was changed.');
    } else say(e instanceof Error ? e.message : 'Something went wrong while processing.', 'error');
    return null;
  }
}

export function checkImageFile(file: File): string | null {
  const known = TYPES.includes(file.type) || (!file.type && /\.(png|jpe?g|webp|bmp)$/i.test(file.name));
  if (!known)
    return /heic|heif/i.test(file.type + file.name)
      ? 'This is a HEIC photo, which browsers cannot open. Save it as JPEG and try again.'
      : 'TrueStroke opens PNG, JPEG, WebP and BMP pictures. This file is something else.';
  if (file.size > MAX_FILE) return 'This picture is larger than 80 MB. Save a smaller copy and try again.';
  if (file.size === 0) return 'This file is empty.';
  return null;
}

/** Photo in, project out: opens the Scan step with the page corners already looked for. */
export async function importPhoto(file: File, name?: string): Promise<boolean> {
  const problem = checkImageFile(file);
  if (problem) {
    say(problem, 'error');
    return false;
  }
  const id = createId('p');
  let info;
  try {
    info = await engine.run('open', { key: id, blob: file, maxPixels: MAX_PIXELS });
  } catch (e) {
    if (!(e instanceof Cancelled)) say(e instanceof Error ? e.message : 'This picture could not be opened.', 'error');
    return false;
  }
  if (info.width < 32 || info.height < 32) {
    say('This picture is too small to trace. It needs at least 32 pixels on each side.', 'error');
    return false;
  }
  const { settings } = useApp.getState(),
    { art } = info,
    logo = art.solid;
  const originalAsset = putAsset(file);
  const scan: ScanState = {
    originalAsset,
    originalName: file.name || 'Pasted picture',
    originalWidth: info.width,
    originalHeight: info.height,
    ground: art.ground,
    straightAsset: null,
    preparedAsset: null,
    geometry: { ...DEFAULT_GEOMETRY, quad: info.paper?.quad ?? null },
    // Clean artwork has no paper or shadows to correct.
    tone: { ...(logo ? NEUTRAL_TONE : DEFAULT_TONE), invert: art.lightOnDark },
    extract: { ...DEFAULT_EXTRACT, ...(logo ? { mode: 'logo' as const, ...EXTRACT_MODES.logo } : {}), simple: art.simple },
    refine: refineFor(logo ? 'logo' : 'pencil', info.width, info.height),
    gaps: [],
    stats: null,
    metrics: null,
    gapsJoined: 0,
    extractKey: null,
    refineKey: null,
  };
  const edits = vectorLayer('Artist Edits', { role: 'edits' });
  const doc: TrueStrokeDocument = {
    id,
    name: name ?? (file.name.replace(/\.[^.]+$/, '') || 'Untitled drawing'),
    width: info.width,
    height: info.height,
    // What was see-through stays see-through.
    background: logo && info.cutOut ? 'transparent' : logo || art.lightOnDark ? art.ground : '#ffffff',
    layers: [
      rasterLayer('Original Photograph', { role: 'original', locked: true, visible: false }),
      rasterLayer('Prepared Scan', { role: 'prepared', visible: false }),
      vectorLayer('Extracted Drawing', { role: 'extracted', locked: true, visible: false }),
      vectorLayer('Refined Drawing', { role: 'refined' }),
      edits,
    ],
    activeLayer: edits.id,
    scan,
  };
  openDocument(doc, Date.now(), 'unsaved', 'scan');
  setView({ reference: settings.blueUnderlay ? 'blue' : 'off', scanView: 'photo' });
  useApp.getState().set({ screen: 'editor', dialog: null });
  photoKey.main = id;
  if (info.width < info.fullWidth)
    say(`This photo is very large, so it is worked on at ${info.width} × ${info.height}. The full original stays in the project.`);
  if (art.simple) say('This looks like a shiny logo, so you get its outline with one colour inside.');
  else if (logo) say('This looks like a logo, so it becomes solid shapes. Later, tap a letter or any other part to recolour or move it.');
  else if (art.lightOnDark) say('This is light on dark, so the light marks will be traced. You can change that in the Lines step.');
  if (!logo && Math.max(info.fullWidth, info.fullHeight) < 1000)
    say('This picture is small, so thin lines may break. The full-size photo from the camera, not one sent through a chat, gives cleaner lines.');
  if (info.paper) say('Found the edges of the page. Drag a corner if one is off.');
  void refreshPreview();
  return true;
}

/** Which photo each worker holds. A worker that was cancelled or replaced loads it again on demand. */
const photoKey = { main: '', preview: '' };

async function withPhoto<T>(which: 'main' | 'preview', run: () => Promise<T>): Promise<T> {
  const doc = currentDoc()!;
  const blob = assetBlob(doc.scan!.originalAsset);
  if (!blob) throw new EngineError('The original photo is missing from this project.');
  const worker = which === 'main' ? engine : previewEngine;
  const open = () =>
    worker.run('open', { key: doc.id, blob, maxPixels: MAX_PIXELS }).then(() => {
      photoKey[which] = doc.id;
    });
  if (photoKey[which] !== doc.id) await open();
  try {
    return await run();
  } catch (e) {
    if (e instanceof EngineError && e.missing) {
      await open();
      return run();
    }
    throw e;
  }
}

// ---- Scan step ----------------------------------------------------------------------------------

let previewBusy = false,
  previewAgain = false;
/** Keeps one preview in flight and only ever computes the latest settings. */
export async function refreshPreview(): Promise<void> {
  if (previewBusy) {
    previewAgain = true;
    return;
  }
  previewBusy = true;
  try {
    do {
      previewAgain = false;
      const doc = currentDoc();
      if (!doc?.scan) break;
      const { geometry, tone } = doc.scan;
      const { bitmap } = await withPhoto('preview', () => previewEngine.run('preview', { key: doc.id, geometry, tone, maxSide: 1000 }));
      if (currentDoc()?.id === doc.id) {
        get().preview?.close();
        set({ preview: bitmap });
      } else bitmap.close();
    } while (previewAgain);
  } catch (e) {
    if (!(e instanceof Cancelled)) say(e instanceof Error ? e.message : 'The preview could not be made.', 'error');
  } finally {
    previewBusy = false;
  }
}

const scanKey = (s: ScanState, size: number) => JSON.stringify([s.geometry, s.tone, size]);
/** Settings each prepared scan was made with, so an unchanged one is not made twice. */
const preparedWith = new Map<string, string>();

/** Notes what a stored scan was made with before its settings first change, e.g. after reopening. */
function rememberPrepared(): void {
  const s = currentDoc()?.scan;
  if (s?.preparedAsset && !preparedWith.has(s.preparedAsset)) preparedWith.set(s.preparedAsset, scanKey(s, useApp.getState().settings.workingSize));
}

export function setTone(p: Partial<ToneParams>, label = 'Adjust scan'): void {
  rememberPrepared();
  editScan(label, (s) => ({ ...s, tone: { ...s.tone, ...p } }), `tone:${Object.keys(p).join()}`);
  if (get().view.scanView === 'photo') setView({ scanView: 'page' });
  void refreshPreview();
}
export function setGeometry(p: Partial<ScanGeometry>, label = 'Adjust page corners', merge: string | null = null): void {
  rememberPrepared();
  editScan(label, (s) => ({ ...s, geometry: { ...s.geometry, ...p } }), merge);
  void refreshPreview();
}

function editScan(label: string, fn: (s: ScanState) => ScanState, merge: string | null): void {
  change(label, (d) => (d.scan ? { ...d, scan: fn(d.scan) } : d), merge);
}

async function prepareScan(): Promise<boolean> {
  const doc = currentDoc();
  if (!doc?.scan) return false;
  const maxSide = useApp.getState().settings.workingSize;
  const key = scanKey(doc.scan, maxSide);
  if (doc.scan.preparedAsset && (preparedWith.get(doc.scan.preparedAsset) ?? key) === key) {
    preparedWith.set(doc.scan.preparedAsset, key);
    return true;
  }
  const { geometry, tone } = doc.scan;
  const out = await working('Preparing the scan', (progress) =>
    withPhoto('main', () => engine.run('prepare', { key: doc.id, geometry, tone, maxSide }, progress)),
  );
  if (!out || currentDoc()?.id !== doc.id) return false;
  const prepared = putAsset(out.prepared.blob, out.prepared.bitmap),
    straight = putAsset(out.straight.blob, out.straight.bitmap);
  preparedWith.set(prepared, key);
  patch((d) => {
    const resized = d.width !== out.width || d.height !== out.height;
    const next: TrueStrokeDocument = {
      ...d,
      width: out.width,
      height: out.height,
      scan: {
        ...d.scan!,
        preparedAsset: prepared,
        straightAsset: straight,
        ...(resized && !d.scan!.stats ? { refine: { ...d.scan!.refine, ...sizes(d.scan!.extract.mode, out.width, out.height) } } : {}),
      },
    };
    return {
      ...next,
      layers: next.layers.map((l) =>
        l.role === 'original' && l.type === 'raster' ? { ...l, asset: straight } : l.role === 'prepared' && l.type === 'raster' ? { ...l, asset: prepared } : l,
      ),
    };
  });
  return true;
}

function sizes(mode: ExtractMode, w: number, h: number): Pick<RefineParams, 'maxDisplacement' | 'maxGap' | 'uniformWidth' | 'straight'> {
  const { maxDisplacement, maxGap, uniformWidth, straight } = refineFor(mode, w, h);
  return { maxDisplacement, maxGap, uniformWidth, straight };
}
/** Correction to start from: hand-drawn lines need more than clean artwork. */
export const refineFor = (mode: ExtractMode, w: number, h: number): RefineParams => (mode === 'logo' ? artworkRefineDefaults(w, h) : refineDefaultsFor(w, h));

// ---- Lines step ---------------------------------------------------------------------------------

function extractKeyOf(d: TrueStrokeDocument): string {
  const marks = (layerByRole(d, 'prepared') as RasterLayer | undefined)?.marks ?? [];
  return JSON.stringify([d.scan!.preparedAsset, d.scan!.extract, d.scan!.tone.invert, marks.map((m) => m.id)]);
}

let extractTimer = 0;
export function setExtract(p: Partial<ExtractParams>, label = 'Adjust line extraction'): void {
  editScan(label, (s) => ({ ...s, extract: { ...s.extract, ...p } }), `extract:${Object.keys(p).join()}`);
  clearTimeout(extractTimer);
  extractTimer = window.setTimeout(() => void extractLines(), 280);
}

const same = (a: object, b: object) => (Object.keys(b) as (keyof typeof b)[]).every((k) => a[k] === b[k]);

/** Changes what kind of drawing this is, and with it any settings the artist has not touched. */
export function setMode(mode: ExtractMode, name: string): void {
  const s = currentDoc()?.scan;
  if (!s) return;
  const was = s.extract.mode === 'logo',
    logo = mode === 'logo',
    { invert } = s.tone;
  if (was === logo) {
    setExtract({ mode, ...(mode === 'custom' ? {} : EXTRACT_MODES[mode]) }, `Mode: ${name}`);
    endMerge();
    return;
  }
  rememberPrepared();
  change(`Mode: ${name}`, (d) => {
    const q = d.scan!,
      untouched = same(q.tone, { ...(was ? NEUTRAL_TONE : DEFAULT_TONE), invert }),
      asGiven = same(q.refine, refineFor(q.extract.mode, d.width, d.height));
    return {
      ...d,
      scan: {
        ...q,
        tone: untouched ? { ...(logo ? NEUTRAL_TONE : DEFAULT_TONE), invert } : q.tone,
        // The colours that were left out belong to the other way of tracing.
        extract: { ...q.extract, mode, ...(mode === 'custom' ? {} : EXTRACT_MODES[mode]), skipInks: [], dense: false },
        refine: asGiven ? refineFor(mode, d.width, d.height) : q.refine,
      },
    };
  });
  void retrace();
}

/** Light marks on a dark ground, or dark marks on light paper. */
export function setLightOnDark(invert: boolean): void {
  rememberPrepared();
  change(invert ? 'Light on dark' : 'Dark on light', (d) => {
    const s = d.scan!,
      dark = brightness(s.ground) < 128 ? s.ground : '#1d1f21',
      plain = ['#ffffff', '#1d1f21', s.ground].includes(d.background);
    return { ...d, background: plain ? (invert ? dark : '#ffffff') : d.background, scan: { ...s, tone: { ...s.tone, invert } } };
  });
  void refreshPreview();
  if (get().stage === 'lines') void retrace();
  else if (get().view.scanView === 'photo') setView({ scanView: 'page' });
}
const brightness = (hex: string) => [1, 3, 5].reduce((s, i, k) => s + parseInt(hex.slice(i, i + 2), 16) * [0.3, 0.59, 0.11][k]!, 0);

/** Makes the scan again if its settings changed, then the lines. */
async function retrace(): Promise<void> {
  clearTimeout(extractTimer);
  if (get().busy) engine.cancelQuietly();
  if (await prepareScan()) await extractLines();
}

let extractRun = 0;
export async function extractLines(force = false): Promise<boolean> {
  clearTimeout(extractTimer);
  const doc = currentDoc();
  if (!doc?.scan?.preparedAsset) return false;
  const key = extractKeyOf(doc);
  if (!force && doc.scan.extractKey === key) return true;
  // A newer request replaces one that is still running.
  if (get().busy) engine.cancelQuietly();
  const run = ++extractRun;
  const layer = layerByRole(doc, 'prepared') as RasterLayer | undefined;
  const scan = layer?.marks.length ? await composeScan(doc, layer) : assetBlob(doc.scan.preparedAsset)!;
  const params = doc.scan.extract;
  const out = await working('Finding lines', (progress) => engine.run('extract', { scan, params, lightOnDark: doc.scan!.tone.invert }, progress));
  if (!out || run !== extractRun || currentDoc()?.id !== doc.id) return false;
  const traced = new Map(objectsOfRole(currentDoc()!, 'extracted').map((o) => [o.id, o.color]));
  const recolored = (o: VectorObject) => !!o.sources?.length && o.sources.every((id) => traced.has(id) && traced.get(id) !== o.color);
  const lostEdits = objectsOfRole(currentDoc()!, 'refined').filter((o) => o.edited || recolored(o)).length;
  // White shapes on a white canvas would be there but not to be seen, so the canvas takes the art's own ground.
  const ground = out.ground ?? doc.scan.ground;
  patch((d) => ({
    ...d,
    background: out.ground && ['#ffffff', d.scan!.ground].includes(d.background) ? out.ground : d.background,
    scan: { ...d.scan!, ground, gaps: out.gaps, stats: out.stats, extractKey: key, refineKey: null },
    layers: d.layers.map((l) =>
      l.role === 'extracted' && l.type === 'vector' ? { ...l, objects: out.objects } : l.role === 'refined' && l.type === 'vector' ? { ...l, objects: [] } : l,
    ),
  }));
  if (!out.objects.length && !out.stats.flooded) say('No lines found with these settings. Try raising Sensitivity, or lower Clear paper in the Scan step.');
  if (lostEdits) say(`Lines were traced again, which replaced ${lostEdits} stroke${lostEdits > 1 ? 's' : ''} you had edited. Undo brings them back.`);
  await refineLines(true);
  return true;
}

// ---- Refine step --------------------------------------------------------------------------------

let refineBusy = false,
  refineAgain = false;
export function setRefine(p: Partial<RefineParams>, label = 'Adjust correction'): void {
  editScan(label, (s) => ({ ...s, refine: { ...s.refine, ...p } }), `refine:${Object.keys(p).join()}`);
  void refineLines();
}

/** Recomputes the refined layer from the extracted lines, keeping strokes the artist has edited. */
export async function refineLines(fresh = false): Promise<void> {
  if (refineBusy) {
    refineAgain = true;
    return;
  }
  refineBusy = true;
  try {
    do {
      refineAgain = false;
      const doc = currentDoc();
      if (!doc?.scan) break;
      const key = JSON.stringify([doc.scan.extractKey, doc.scan.refine]);
      if (!fresh && doc.scan.refineKey === key) break;
      const extracted = objectsOfRole(doc, 'extracted');
      const previous = fresh ? null : objectsOfRole(doc, 'refined');
      const out = await previewEngine.run('refine', {
        extracted,
        gaps: doc.scan.gaps,
        params: doc.scan.refine,
        unit: pixelUnit(doc.width, doc.height),
        previous,
      });
      fresh = false;
      if (currentDoc()?.id !== doc.id || currentDoc()?.scan?.extractKey !== doc.scan.extractKey) break;
      set({ engineMs: previewEngine.lastMs });
      patch((d) => ({
        ...d,
        scan: { ...d.scan!, metrics: out.metrics, gapsJoined: out.gapsJoined, refineKey: key },
        layers: d.layers.map((l) => (l.role === 'refined' && l.type === 'vector' ? { ...l, objects: out.objects } : l)),
      }));
    } while (refineAgain);
  } catch (e) {
    if (!(e instanceof Cancelled)) say(e instanceof Error ? e.message : 'The lines could not be refined.', 'error');
  } finally {
    refineBusy = false;
  }
}

/** Applies correction settings to the selected strokes only. */
export function refineSelection(p: RefineParams): void {
  const d = currentDoc();
  if (!d) return;
  const unit = pixelUnit(d.width, d.height);
  let done = 0;
  change('Refine selection', (doc) =>
    updateObjects(doc, get().selection, (o) => {
      if (o.text || o.picture) return o;
      const source = o.raw?.length ? o : { ...o, raw: o.paths.map(rawOf) };
      const r = refineObject(source, p, unit);
      done++;
      return { ...r.object, edited: true };
    }),
  );
  if (done) say(`Refined ${done} stroke${done > 1 ? 's' : ''}.`);
}

/** Puts selected strokes back to the line exactly as it was traced from the paper. */
export function restoreSelection(): void {
  const d = currentDoc();
  if (!d?.scan) return;
  const unit = pixelUnit(d.width, d.height),
    p = { ...d.scan.refine, strength: 0, simplify: 12, widthConsistency: 0, widthScale: 1, widthMode: 'original' as const };
  change('Restore traced line', (doc) =>
    updateObjects(doc, get().selection, (o) => (o.raw?.length ? { ...refineObject(o, p, unit).object, edited: true } : o)),
  );
}

function rawOf(p: VectorLayer['objects'][number]['paths'][number]) {
  const points: number[] = [];
  for (const [i, n] of p.nodes.entries()) {
    const m = p.nodes[(i + 1) % p.nodes.length]!;
    if (i === p.nodes.length - 1 && !p.closed) {
      points.push(n.x, n.y, n.w);
      break;
    }
    for (let k = 0; k < 24; k++) {
      const t = k / 24,
        v = 1 - t,
        a = v * v * v,
        b = 3 * v * v * t,
        c = 3 * v * t * t,
        e = t * t * t;
      points.push(
        a * n.x + b * (n.x + n.outX) + c * (m.x + m.inX) + e * m.x,
        a * n.y + b * (n.y + n.outY) + c * (m.y + m.inY) + e * m.y,
        n.w + (m.w - n.w) * t,
      );
    }
  }
  return { points, closed: p.closed };
}

// ---- Moving between steps -----------------------------------------------------------------------

/** Goes to a step, first bringing everything it depends on up to date. */
export async function goTo(stage: Stage): Promise<void> {
  const doc = currentDoc();
  if (!doc) return;
  endMerge();
  const from = get().stage;
  if (stage === 'scan') {
    set({ stage, tool: 'select', selection: new Set() });
    if (!get().preview) void refreshPreview();
    return;
  }
  if (!doc.scan) {
    set({ stage });
    return;
  }
  if (from === 'scan' || !doc.scan.preparedAsset) {
    if (!(await prepareScan())) return;
    if (!(await extractLines())) {
      if (currentDoc()?.scan?.preparedAsset) set({ stage: 'lines' });
      return;
    }
  } else if (stage !== 'lines' || !doc.scan.stats) {
    if (!(await extractLines())) return;
  }
  set({ stage, selection: new Set(), tool: 'select' });
  if (stage !== 'lines') await refineLines();
}

export function cleanScan(): void {
  const d = currentDoc(),
    l = d && layerByRole(d, 'prepared');
  if (!l) return;
  patch((doc) => ({ ...updateLayer(doc, l.id, (q) => ({ ...q, visible: true, locked: false })), activeLayer: l.id }));
  set({ stage: 'draw', tool: 'eraser', view: { ...get().view, reference: 'off' } });
  say('Rub out marks on the scan you do not want, then go back to Lines to trace again.');
}

export const preloadImages = (d: TrueStrokeDocument): Promise<unknown> =>
  Promise.all([d.scan?.straightAsset, d.scan?.preparedAsset].filter((a): a is string => !!a).map((a) => loadBitmap(a).catch(() => null)));
