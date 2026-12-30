import type { FontData, LayerEdge, Palette, Rect, Template, TrueStrokeDocument, VectorObject, PageSize } from '@truestroke/core';
import {
  artworkOf,
  createId,
  createObject,
  edgeOf,
  fontsOf,
  fromTemplate,
  layerByRole,
  maskPaths,
  objectBounds,
  placeInto,
  rectPath,
  transformObject,
  unionBounds,
  vectorLayer,
} from '@truestroke/core';
import { useApp } from './app';
import { assetBlob, clearAssets, putAsset } from './assets';
import { paperBehind } from './colour';
import type { ProjectRow } from './db';
import { db, storageMessage, unpack } from './db';
import { change, currentDoc, openDocument, select, useEditor } from './editor';
import { saveProject, toBlob } from './projects';
import { loadFont } from './text';
import { checkImageFile } from './workflow';

const say = useApp.getState().toast;

/** Artwork on its way to another page, with the pictures it needs. */
export interface Carried {
  name: string;
  objects: VectorObject[];
  page: { width: number; height: number };
  /** The thick edge of a drawing coloured as a logo; it belongs to the look. */
  edge?: LayerEdge;
  assets: Map<string, Blob>;
}
let carried: Carried | null = null;
export const carriedNow = (): Carried | null => carried;
export const dropCarried = (): void => {
  carried = null;
};

function pack(d: TrueStrokeDocument, blob: (id: string) => Blob | undefined): Carried | null {
  const objects = artworkOf(d),
    edge = d.look && d.layers.map((l) => (l.type === 'vector' && l.visible ? edgeOf(l) : null)).find((e) => !!e),
    assets = new Map<string, Blob>();
  for (const o of objects) {
    const b = o.picture && blob(o.picture.asset);
    if (b) assets.set(o.picture!.asset, b);
  }
  return objects.length ? { name: d.name, objects, page: { width: d.width, height: d.height }, assets, ...(edge ? { edge } : {}) } : null;
}

/** Takes the open drawing along and offers the templates. */
export function carryDrawing(): void {
  const d = currentDoc();
  carried = d && pack(d, assetBlob);
  if (!carried) say('There are no lines or colours here yet. Trace or draw something first.');
  else useApp.getState().set({ dialog: 'templates' });
}

export async function templateFonts(t: Template): Promise<(id: string) => FontData> {
  const list = await Promise.all(fontsOf(t).map(loadFont));
  return (font) => list.find((f) => f.id === font) ?? list[0]!;
}

/** Opens a new page made from a template, with the carried drawing in its place. */
export async function openTemplate(template: Template, size: PageSize, palette: Palette): Promise<void> {
  try {
    const doc = fromTemplate({ template, size, palette }, await templateFonts(template)),
      art = carried;
    if (useEditor.getState().history && useEditor.getState().saved !== 'saved' && !(await saveProject())) return;
    carried = null;
    clearAssets();
    openDocument(doc, Date.now(), 'unsaved', 'draw');
    useEditor.setState({ tool: 'select' });
    useApp.getState().set({ screen: 'editor', dialog: null });
    if (art) {
      await putArtwork(art);
      change('Name', (d) => ({ ...d, name: `${art.name}, ${size.name}` }), null);
    }
  } catch (e) {
    say(e instanceof Error ? e.message : 'The template could not be opened.', 'error');
  }
}

/** The box a drawing goes into: a marked place, or the middle of the page. */
const boxFor = (d: TrueStrokeDocument, at: number): { box: Rect; spot: number } => {
  const spots = d.guide?.spots ?? [],
    spot = Math.min(at, spots.length - 1);
  return spot >= 0 ? { box: spots[spot]!, spot } : { box: { x: d.width * 0.15, y: d.height * 0.15, width: d.width * 0.7, height: d.height * 0.7 }, spot: -1 };
};

function addAbove(
  label: string,
  name: string,
  make: (d: TrueStrokeDocument, box: Rect) => VectorObject[],
  at: number,
  own?: (made: VectorObject[]) => LayerEdge | null,
): void {
  const d = currentDoc();
  if (!d) return;
  const { box, spot } = boxFor(d, at),
    objects = make(d, box);
  if (!objects.length) return;
  const kept = own?.(objects);
  // A light edge keeps a character from sinking into a busy background.
  const layer = vectorLayer(name.slice(0, 60), {
    objects,
    ...(kept ? { edge: kept } : d.guide && d.guide.kind !== 'logo' ? { edge: { color: '#ffffff', width: Math.max(d.width, d.height) * 0.006 } } : {}),
  });
  change(label, (q) => {
    const below = layerByRole(q, 'colour'),
      i = below ? q.layers.findIndex((l) => l.id === below.id) + 1 : q.layers.length,
      layers = q.layers.slice();
    layers.splice(i, 0, layer);
    const spots = (q.guide?.spots ?? []).filter((_, n) => n !== spot);
    return { ...q, layers, activeLayer: layer.id, ...(q.guide ? { guide: { kind: q.guide.kind, ...(spots.length ? { spots } : {}) } } : {}) };
  });
  useEditor.setState({ tool: 'select' });
  select(objects.map((o) => o.id));
}

export async function putArtwork(art: Carried, at = 0): Promise<void> {
  // A drawing without colour gets white paper behind it.
  const paper = currentDoc()?.guide && !art.objects.some((o) => o.fill || o.picture || o.kind === 'shape') ? await paperBehind(art.objects, art.page) : [];
  // Pictures get names of their own here, so nothing is shared between two projects.
  const names = new Map([...art.assets].map(([id, b]) => [id, putAsset(b)]));
  addAbove(
    'Put in a drawing',
    art.name,
    (d, box) =>
      placeInto([...paper, ...art.objects.filter((o) => !o.picture || names.has(o.picture.asset))], box, art.page, d).map((o) =>
        o.picture ? { ...o, picture: { ...o.picture, asset: names.get(o.picture.asset)! } } : o,
      ),
    at,
    (made) => {
      const was = unionBounds(art.objects.map(objectBounds)),
        is = unionBounds(made.map(objectBounds)),
        e = art.edge;
      if (!e || !was || !is) return null;
      const k = is.width / Math.max(1, was.width);
      return { ...e, width: e.width * k, ...(e.drop ? { drop: e.drop * k } : {}), ...(e.outer ? { outer: { ...e.outer, width: e.outer.width * k } } : {}) };
    },
  );
}

/** Puts a saved drawing on the open page. */
export async function placeProject(row: ProjectRow, at = 0): Promise<void> {
  try {
    const blobs = new Map((await db.assets.where('project').equals(row.id).toArray()).map((a) => [a.id, unpack(a.blob)])),
      art = pack(row.document, (id) => blobs.get(id));
    if (!art) {
      say(`${row.name} has no lines or colours yet. Open it and trace the drawing first.`);
      return;
    }
    await putArtwork(art, at);
    useApp.getState().set({ dialog: null });
  } catch (e) {
    say(storageMessage(e), 'error');
  }
}

const MAX_SIDE = 3000,
  MASK_SIDE = 1000;
/** Puts a picture on the open page. One with a see-through background is cut out along its own edge. */
export async function placePicture(file: File, at = 0): Promise<void> {
  const problem = checkImageFile(file);
  if (problem) {
    say(problem, 'error');
    return;
  }
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }),
      k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height)),
      width = Math.max(1, Math.round(bitmap.width * k)),
      height = Math.max(1, Math.round(bitmap.height * k)),
      m = Math.min(1, MASK_SIDE / Math.max(width, height)),
      c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(width * m));
    c.height = Math.max(1, Math.round(height * m));
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(bitmap, 0, 0, c.width, c.height);
    const px = g.getImageData(0, 0, c.width, c.height).data,
      cover = new Uint8Array(c.width * c.height);
    let clear = 0;
    for (let i = 0; i < cover.length; i++) if ((cover[i] = px[i * 4 + 3]!) < 128) clear++;
    let blob: Blob = file;
    if (k < 1) {
      c.width = width;
      c.height = height;
      c.getContext('2d')!.drawImage(bitmap, 0, 0, width, height);
      blob = await toBlob(c, clear ? 'image/png' : 'image/jpeg', 0.92);
    }
    bitmap.close();
    const cut = clear > cover.length * 0.005 ? maskPaths(cover, Math.max(1, Math.round(width * m)), Math.max(1, Math.round(height * m)), 1 / m) : [],
      paths = cut.length ? cut : [rectPath({ x: 0, y: 0 }, { x: width, y: height }, 1)];
    addAbove(
      'Put in a picture',
      file.name.replace(/\.[^.]+$/, '') || 'Picture',
      (_, box) => {
        const asset = putAsset(blob),
          o = createObject({ kind: 'shape', origin: 'picture', color: '#808080', paths, picture: { asset, width, height, place: [1, 0, 0, 1, 0, 0] } }),
          b = objectBounds(o)!,
          s = Math.min(box.width / b.width, box.height / b.height);
        return [
          {
            ...transformObject(o, [s, 0, 0, s, box.x + box.width / 2 - (b.x + b.width / 2) * s, box.y + box.height / 2 - (b.y + b.height / 2) * s]),
            id: createId('s'),
          },
        ];
      },
      at,
    );
    useApp.getState().set({ dialog: null });
  } catch {
    say('This picture could not be opened.', 'error');
  }
}
