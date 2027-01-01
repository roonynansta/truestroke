import type { Layer, Path, RasterLayer, Raster, Rect, TrueStrokeDocument, VectorObject } from '@truestroke/core';
import {
  averageWidth,
  bandsOf,
  edgeOf,
  edgePasses,
  fromHex,
  fullBounds,
  hasVariableWidth,
  isPainted,
  paperOf,
  segmentCount,
  strokeOutline,
} from '@truestroke/core';
import { assetBitmap, loadBitmap } from '../state/assets';
import type { Look, Painted } from './paints';
import { paintAll, painted } from './paints';

export type Ctx = CanvasRenderingContext2D;

export function tracePath(p: Path, out: Path2D): void {
  const { nodes } = p;
  if (!nodes.length) return;
  out.moveTo(nodes[0]!.x, nodes[0]!.y);
  if (nodes.length === 1) out.lineTo(nodes[0]!.x + 0.01, nodes[0]!.y);
  for (let i = 0; i < segmentCount(p); i++) {
    const a = nodes[i]!,
      b = nodes[(i + 1) % nodes.length]!;
    out.bezierCurveTo(a.x + a.outX, a.y + a.outY, b.x + b.inX, b.y + b.inY, b.x, b.y);
  }
  if (p.closed) out.closePath();
}

interface Shape {
  path: Path2D;
  fill: CanvasFillRule | null;
  width: number;
}
const shapes = new WeakMap<VectorObject, Shape>();

/** Canvas form of an object, built once. Objects never change in place, so this is always current. */
export function shapeOf(o: VectorObject): Shape {
  let s = shapes.get(o);
  if (s) return s;
  const path = new Path2D();
  if (o.kind === 'stroke' && o.paths.some(hasVariableWidth)) {
    for (const loop of o.paths.flatMap(strokeOutline)) {
      path.moveTo(loop[0]!, loop[1]!);
      for (let i = 2; i < loop.length; i += 2) path.lineTo(loop[i]!, loop[i + 1]!);
      path.closePath();
    }
    s = { path, fill: 'nonzero', width: 0 };
  } else {
    for (const p of o.paths) tracePath(p, path);
    s = { path, fill: o.kind === 'shape' ? 'evenodd' : null, width: averageWidth(o) };
  }
  shapes.set(o, s);
  return s;
}

const loopsOf = (loops: number[][]): Path2D => {
  const path = new Path2D();
  for (const loop of loops) {
    path.moveTo(loop[0]!, loop[1]!);
    for (let i = 2; i < loop.length; i += 2) path.lineTo(loop[i]!, loop[i + 1]!);
    path.closePath();
  }
  return path;
};
const under = new WeakMap<number[][], Path2D>();

/** A shape in one colour, grown on every side. */
function grown(ctx: Ctx, path: Path2D, rule: CanvasFillRule, color: string, grow: number): void {
  ctx.fillStyle = color;
  ctx.fill(path, rule);
  if (grow <= 0) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = grow * 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(path);
}

/** The even edge around everything on a layer, laid under all of it. */
function drawEdge(ctx: Ctx, objects: VectorObject[], color: string, width: number): void {
  for (const o of objects) {
    const s = shapeOf(o);
    if (s.fill) grown(ctx, s.path, s.fill, color, width);
    else {
      ctx.strokeStyle = color;
      ctx.lineWidth = s.width + width * 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke(s.path);
    }
    for (const b of bandsOf(o)) {
      let path = s.path;
      if (b.loops && !(path = under.get(b.loops)!)) under.set(b.loops, (path = loopsOf(b.loops)));
      grown(ctx, path, b.loops ? 'nonzero' : 'evenodd', color, b.grow + width);
    }
  }
}

export function drawObject(ctx: Ctx, o: VectorObject, alpha = 1, color?: string, look?: Look): void {
  const s = shapeOf(o);
  ctx.globalAlpha = alpha * o.opacity;
  if (o.trim && !color)
    for (const b of bandsOf(o)) {
      let path = s.path;
      if (b.loops && !(path = under.get(b.loops)!)) under.set(b.loops, (path = loopsOf(b.loops)));
      grown(ctx, path, b.loops ? 'nonzero' : 'evenodd', b.color, b.grow);
    }
  if (o.picture && !color) {
    const img = assetBitmap(o.picture.asset);
    if (!img) return;
    ctx.save();
    ctx.clip(s.path, 'evenodd');
    ctx.transform(...o.picture.place);
    ctx.drawImage(img, 0, 0, o.picture.width, o.picture.height);
    ctx.restore();
    return;
  }
  const p = look && !color && isPainted(o, look.light) ? painted(o, look) : null;
  if (p) {
    ctx.save();
    ctx.clip(s.path, 'evenodd');
    ctx.drawImage(p.image, p.box.x, p.box.y, p.box.width, p.box.height);
    ctx.restore();
    return;
  }
  if (s.fill) {
    ctx.fillStyle = color ?? o.color;
    ctx.fill(s.path, s.fill);
    return;
  }
  ctx.strokeStyle = color ?? o.color;
  ctx.lineWidth = s.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(s.path);
}

const composed = new WeakMap<RasterLayer, { canvas: HTMLCanvasElement; base: ImageBitmap | null }>();

/** The layer's image with its paint and eraser marks, or null while the image loads. */
export function layerImage(l: RasterLayer, width: number, height: number, paper = '#ffffff'): CanvasImageSource | null {
  const base = l.asset ? assetBitmap(l.asset) : null;
  if (l.asset && !base) return null;
  if (!l.marks.length) return base;
  const hit = composed.get(l);
  if (hit && hit.base === base) return hit.canvas;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  if (base) ctx.drawImage(base, 0, 0, width, height);
  for (const m of l.marks) {
    // On the scan, rubbing out means "blank paper"; on a paint layer it means see-through.
    ctx.globalCompositeOperation = m.erase && l.role !== 'prepared' ? 'destination-out' : 'source-over';
    drawObject(ctx, m, 1, m.erase ? paper : undefined);
  }
  composed.set(l, { canvas, base });
  return canvas;
}

export function drawLayer(
  ctx: Ctx,
  l: Layer,
  d: { width: number; height: number; scan?: TrueStrokeDocument['scan']; light?: TrueStrokeDocument['light'] },
  live?: ReadonlyMap<string, VectorObject> | null,
  clip?: Rect,
  more?: Pick<Look, 'images' | 'small'>,
): void {
  if (l.type === 'raster') {
    const img = layerImage(l, d.width, d.height, d.scan ? paperOf(d.scan) : undefined);
    if (img) {
      ctx.globalAlpha = l.opacity;
      ctx.drawImage(img, 0, 0, d.width, d.height);
    }
    return;
  }
  const look: Look = { light: d.light ?? null, page: { width: d.width, height: d.height }, ...more };
  const edge = edgeOf(l);
  if (edge) {
    ctx.globalAlpha = l.opacity;
    const seen = l.objects.filter((o) => o.visible).map((o) => live?.get(o.id) ?? o);
    for (const p of edgePasses(edge)) {
      ctx.save();
      ctx.translate(0, p.dy);
      drawEdge(ctx, seen, p.color, p.width);
      ctx.restore();
    }
  }
  for (const o of l.objects) {
    if (!o.visible) continue;
    const q = live?.get(o.id) ?? o;
    if (clip && !live?.has(o.id)) {
      const b = fullBounds(q);
      if (b && (b.x > clip.x + clip.width || b.y > clip.y + clip.height || b.x + b.width < clip.x || b.y + b.height < clip.y)) continue;
    }
    drawObject(ctx, q, l.opacity, undefined, look);
  }
}
export interface RenderOptions {
  maxSide?: number;
  scale?: number;
  background?: string | null;
  layers?: Layer[];
  region?: Rect;
  /** Coloured areas that are painted already. */
  images?: Map<string, Painted>;
  /** Made at once from the small pictures the screen uses; good for a preview. */
  quick?: boolean;
}

/** Draws the finished artwork to a new canvas, for export and thumbnails. */
/** Shapes stay sharp at any size, so a drawing made from a small picture is saved large enough to be clear. */
export const clearScale = (width: number, height: number): number => {
  const long = Math.max(width, height, 1);
  return long < 1000 ? Math.min(20, Math.ceil(8000 / long) / 4) : 1;
};

export async function renderDocument(d: TrueStrokeDocument, o: RenderOptions = {}): Promise<HTMLCanvasElement> {
  const r = o.region ?? { x: 0, y: 0, width: d.width, height: d.height };
  const scale = o.scale ?? Math.min(1, (o.maxSide ?? Infinity) / Math.max(r.width, r.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(r.width * scale));
  canvas.height = Math.max(1, Math.round(r.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This size is too large for this browser. Choose a smaller scale.');
  if (o.background) {
    ctx.fillStyle = o.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  let layers = o.layers ?? d.layers.filter((l) => l.visible);
  // Before any lines exist, show the photo instead of an empty page.
  if (!o.layers && d.scan && !d.scan.stats)
    layers = [{ id: 't', type: 'raster', name: '', visible: true, locked: true, opacity: 1, asset: d.scan.preparedAsset ?? d.scan.originalAsset, marks: [] }];
  await Promise.all(layers.map((l) => (l.type === 'raster' && l.asset ? loadBitmap(l.asset).catch(() => null) : null)));
  await Promise.all(
    layers.flatMap((l) => (l.type === 'vector' ? l.objects : [])).map((q) => (q.picture ? loadBitmap(q.picture.asset).catch(() => null) : null)),
  );
  const images = o.images ?? (o.quick ? undefined : await paintAll(layers, { light: d.light ?? null, page: d }, scale));
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(canvas.width / r.width, 0, 0, canvas.height / r.height, (-r.x * canvas.width) / r.width, (-r.y * canvas.height) / r.height);
  for (const l of layers) drawLayer(ctx, l, d, null, undefined, images ? { images } : { small: true });
  return canvas;
}

/** Prepared scan plus clean-up marks as pixels for the engine. */
export async function composeScan(d: TrueStrokeDocument, l: RasterLayer): Promise<Raster> {
  if (l.asset) await loadBitmap(l.asset);
  const canvas = document.createElement('canvas');
  canvas.width = d.width;
  canvas.height = d.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(layerImage(l, d.width, d.height, paperOf(d.scan!))!, 0, 0);
  return ctx.getImageData(0, 0, d.width, d.height) as Raster;
}

const tints = new WeakMap<ImageBitmap, { paper: string; canvas: HTMLCanvasElement }>();
/** The drawing in non-photo blue on clear ground, like the pencil under an animator's inks. */
export function blueprint(bitmap: ImageBitmap, paper: string): HTMLCanvasElement {
  const hit = tints.get(bitmap);
  if (hit?.paper === paper) return hit.canvas;
  const [r, g, b] = fromHex(paper),
    c = document.createElement('canvas');
  const k = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  c.width = Math.round(bitmap.width * k);
  c.height = Math.round(bitmap.height * k);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height),
    p = img.data;
  for (let i = 0; i < p.length; i += 4) {
    const ink = Math.abs((r - p[i]!) * 77 + (g - p[i + 1]!) * 150 + (b - p[i + 2]!) * 29) / 256;
    p[i] = 58;
    p[i + 1] = 158;
    p[i + 2] = 206;
    p[i + 3] = Math.min(255, Math.max(0, ink - 12) * 1.9);
  }
  ctx.putImageData(img, 0, 0);
  tints.set(bitmap, { paper, canvas: c });
  return c;
}
