import type { Layer, Rect, TrueStrokeDocument, VectorLayer, VectorObject } from '@truestroke/core';
import { displacementOf, flatOf, fromHex, layerByRole, objectBounds, paperOf, timeStamp, toHex, unionBounds } from '@truestroke/core';
import { assetBitmap } from '../state/assets';
import type { SourceName } from '../state/editor';
import { easyOn } from '../state/easy';
import { selectedObjects, useEditor } from '../state/editor';
import { pickedPieces } from '../state/pieces';
import type { Ctx } from './compose';
import { blueprint, drawLayer, drawObject, shapeOf } from './compose';
import { forgetWaiting } from './paints';
import type { Viewport } from './viewport';

interface Colors {
  workspace: string;
  accent: string;
  accentInk: string;
  proof: string;
  line: string;
  panel: string;
  text: string;
}
let colors: Colors | null = null;
export function readColors(): void {
  const s = getComputedStyle(document.documentElement),
    v = (n: string) => s.getPropertyValue(n).trim();
  colors = {
    workspace: v('--workspace'),
    accent: v('--accent'),
    accentInk: v('--accent-ink'),
    proof: v('--proof'),
    line: v('--border'),
    panel: v('--panel'),
    text: v('--text'),
  };
}

export interface Overlay {
  marquee: Rect | null;
  lasso: { x: number; y: number }[] | null;
  /** Stroke being drawn. */
  draft: VectorObject | null;
  brush: { x: number; y: number; r: number } | null;
  rotating: number;
}

/** Size of what the canvas shows: the photo itself in the Scan step, the artwork otherwise. */
export function sceneSize(): { width: number; height: number; kind: string } {
  const { history, stage, view, preview } = useEditor.getState();
  const d = history!.present;
  if (stage === 'scan' && d.scan) {
    if (view.scanView === 'photo' || !preview) return { width: d.scan.originalWidth, height: d.scan.originalHeight, kind: 'photo' };
    const k = 2000 / Math.max(preview.width, preview.height);
    return { width: preview.width * k, height: preview.height * k, kind: 'page' };
  }
  return { width: d.width, height: d.height, kind: 'art' };
}

function artboard(ctx: Ctx, d: { width: number; height: number; scan?: { ground: string } | null }, background: string, zoom: number): void {
  ctx.globalAlpha = 1;
  if (background !== 'transparent') {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, d.width, d.height);
    return;
  }
  const cell = 9 / zoom,
    tile = document.createElement('canvas');
  tile.width = tile.height = 2;
  const t = tile.getContext('2d')!;
  // White letters need darker squares behind them.
  const pale = !d.scan || Math.min(...fromHex(d.scan.ground)) > 200;
  t.fillStyle = pale ? '#ffffff' : d.scan!.ground;
  t.fillRect(0, 0, 2, 2);
  t.fillStyle = pale ? '#dcdcd8' : toHex(fromHex(d.scan!.ground).map((v) => v + 22) as [number, number, number]);
  t.fillRect(0, 0, 1, 1);
  t.fillRect(1, 1, 1, 1);
  const p = ctx.createPattern(tile, 'repeat')!;
  p.setTransform(new DOMMatrix().scale(cell));
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = p;
  ctx.fillRect(0, 0, d.width, d.height);
  ctx.imageSmoothingEnabled = true;
}

function drawSource(ctx: Ctx, d: TrueStrokeDocument, name: SourceName, clip: Rect): void {
  if (name === 'original' || name === 'prepared') {
    const id = name === 'original' ? d.scan?.straightAsset : d.scan?.preparedAsset;
    const img = id ? assetBitmap(id) : null;
    ctx.globalAlpha = 1;
    if (img) ctx.drawImage(img, 0, 0, d.width, d.height);
    return;
  }
  if (name === 'finished') {
    for (const l of d.layers) if (l.type === 'vector' && l.visible) drawLayer(ctx, l, d, null, clip);
    return;
  }
  const l = layerByRole(d, name) as VectorLayer | undefined;
  if (l) drawLayer(ctx, { ...l, opacity: 1 }, d, null, clip);
  if (name === 'refined') {
    const e = layerByRole(d, 'edits');
    if (e?.visible) drawLayer(ctx, e, d, null, clip);
  }
}

const moved = new WeakMap<VectorObject, { x: number; y: number; d: number }[][]>();
/** Largest movement across the drawing, for the legend. */
export function drawMoved(ctx: Ctx, objects: VectorObject[], zoom: number, cap: number, clip: Rect): void {
  const buckets: Path2D[] = Array.from({ length: 6 }, () => new Path2D());
  for (const o of objects) {
    const b = objectBounds(o);
    if (!o.visible || (b && (b.x > clip.x + clip.width || b.y > clip.y + clip.height || b.x + b.width < clip.x || b.y + b.height < clip.y))) continue;
    let m = moved.get(o);
    if (!m) {
      m = displacementOf(o);
      moved.set(o, m);
    }
    for (const line of m)
      for (let i = 1; i < line.length; i++) {
        const p = line[i - 1]!,
          q = line[i]!,
          k = Math.min(5, Math.floor((Math.max(p.d, q.d) / cap) * 6));
        buckets[k]!.moveTo(p.x, p.y);
        buckets[k]!.lineTo(q.x, q.y);
      }
  }
  ctx.lineCap = 'round';
  MOVED_SCALE.forEach((c, i) => {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = c;
    ctx.lineWidth = Math.max(1.4 / zoom, 0.6) * (1 + i * 0.35);
    ctx.stroke(buckets[i]!);
  });
}
/** From "did not move" to "moved as far as allowed". Lightness changes too, so it reads without colour. */
export const MOVED_SCALE = ['#a9c7d3', '#7fb0c4', '#c9a24a', '#d97b35', '#c94a2e', '#8f1f1f'];

export function render(ctx: Ctx, v: Viewport, dpr: number, overlay: Overlay): void {
  if (!colors) readColors();
  const c = colors!;
  forgetWaiting();
  const s = useEditor.getState();
  const d = s.history?.present;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = c.workspace;
  ctx.fillRect(0, 0, v.width, v.height);
  if (!d) return;
  const scene = sceneSize();
  const world = (dx = 0) => ctx.setTransform(v.zoom * dpr, 0, 0, v.zoom * dpr, (v.x + dx) * dpr, v.y * dpr);
  const clip: Rect = { x: -v.x / v.zoom, y: -v.y / v.zoom, width: v.width / v.zoom, height: v.height / v.zoom };
  ctx.imageSmoothingEnabled = v.zoom < 6;
  ctx.imageSmoothingQuality = 'high';

  if (scene.kind !== 'art') {
    world();
    const img = scene.kind === 'photo' ? assetBitmap(d.scan!.originalAsset) : s.preview;
    ctx.fillStyle = d.scan!.ground;
    if (img) {
      // See-through pictures need something behind them.
      ctx.fillRect(0, 0, scene.width, scene.height);
      ctx.drawImage(img, 0, 0, scene.width, scene.height);
    } else {
      ctx.globalAlpha = 0.1;
      ctx.fillRect(0, 0, scene.width, scene.height);
    }
    return;
  }

  // With its background switched off, a coloured logo is saved see-through, and the squares show that.
  const paper = d.layers.some((l) => l.role === 'backdrop' && !l.visible) ? 'transparent' : d.background;
  const { compare, left, right, split } = s.view;
  if (compare === 'slider' && d.scan) {
    const x = Math.round(v.width * split);
    for (const [name, a, b] of [
      [left, 0, x],
      [right, x, v.width],
    ] as const) {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.beginPath();
      ctx.rect(a, 0, b - a, v.height);
      ctx.clip();
      world();
      artboard(ctx, d, paper, v.zoom);
      drawSource(ctx, d, name, clip);
      ctx.restore();
    }
    return;
  }
  if (compare === 'side' && d.scan) {
    const half = v.width / 2;
    for (const [name, i] of [
      [left, 0],
      [right, 1],
    ] as const) {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.beginPath();
      ctx.rect(half * i, 0, half, v.height);
      ctx.clip();
      const dx = (i ? 0.25 : -0.25) * v.width;
      world(dx);
      artboard(ctx, d, paper, v.zoom);
      drawSource(ctx, d, name, { ...clip, x: clip.x - v.width / v.zoom, width: clip.width * 3 });
      ctx.restore();
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = c.line;
    ctx.fillRect(half - 1, 0, 2, v.height);
    return;
  }

  world();
  artboard(ctx, d, paper, v.zoom);
  const underlay = () => {
    // With nothing traced, the picture itself is what there is to look at.
    const bare = s.stage === 'lines' && !!d.scan?.stats?.flooded;
    if ((s.view.reference === 'off' && !bare) || !d.scan?.straightAsset) return;
    const blue = s.view.reference === 'blue' && !bare,
      src = assetBitmap(blue ? d.scan.preparedAsset! : d.scan.straightAsset);
    if (!src) return;
    ctx.globalAlpha = bare ? 1 : s.view.referenceOpacity;
    ctx.drawImage(blue ? blueprint(src, paperOf(d.scan)) : src, 0, 0, d.width, d.height);
  };
  if (compare === 'moved' && d.scan) {
    const l = layerByRole(d, 'refined') as VectorLayer | undefined;
    if (l) {
      for (const o of l.objects) if (o.visible) drawObject(ctx, o, 0.16, '#6b6b6b');
      drawMoved(ctx, l.objects, v.zoom, Math.max(0.5, d.scan.metrics?.maxDisplacement ?? d.scan.refine.maxDisplacement), clip);
    }
    return;
  }
  const focus = s.stage === 'lines' ? 'extracted' : s.stage === 'refine' ? 'refined' : null;
  const rasters = d.layers.filter((l) => l.type === 'raster' && l.visible && !focus);
  for (const l of rasters) drawLayer(ctx, l, d);
  if (s.tool !== 'fill') underlay();
  const list: Layer[] = focus
    ? d.layers.filter((l) => l.role === focus).map((l) => ({ ...l, visible: true, opacity: 1 }))
    : d.layers.filter((l) => l.type === 'vector' && l.visible);
  // A page made to a size shows what will be in the picture and nothing beyond its edge.
  ctx.save();
  if (d.guide) {
    ctx.beginPath();
    ctx.rect(0, 0, d.width, d.height);
    ctx.clip();
  }
  for (const l of list) drawLayer(ctx, l, d, s.live, clip);
  ctx.restore();
  if (overlay.draft) drawObject(ctx, overlay.draft, 1, overlay.draft.erase ? eraserLook(d) : undefined);

  if (s.view.grid && v.zoom > 0.05) drawGrid(ctx, d, v, dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = c.line;
  ctx.lineWidth = 1;
  ctx.strokeRect(Math.round(v.x) - 0.5, Math.round(v.y) - 0.5, Math.round(d.width * v.zoom) + 1, Math.round(d.height * v.zoom) + 1);
  if (d.guide && s.view.guides && s.stage === 'draw') drawGuides(ctx, d, v, c);
  drawSelection(ctx, v, dpr, c, overlay);
}

/** Marks for a page made from a template: where a drawing goes, and what will be covered or cut off. */
function drawGuides(ctx: Ctx, d: TrueStrokeDocument, v: Viewport, c: Colors): void {
  const g = d.guide!,
    at = (r: Rect) => [r.x * v.zoom + v.x, r.y * v.zoom + v.y, r.width * v.zoom, r.height * v.zoom] as const,
    // Dark under light, so that the marks show on every colour.
    twice = (draw: () => void) => {
      ctx.strokeStyle = 'rgba(10,12,16,0.65)';
      ctx.lineWidth = 3.5;
      draw();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      draw();
    };
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [i, r] of (g.spots ?? []).entries()) {
    const [x, y, w, h] = at(r);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(x, y, w, h);
    ctx.setLineDash([7, 6]);
    twice(() => ctx.strokeRect(x, y, w, h));
    ctx.setLineDash([]);
    const long = g.spots!.length > 1 ? `Tap for drawing ${i + 1}` : 'Tap to put your drawing here',
      size = Math.min(15, Math.max(10, w / 11));
    ctx.font = `600 ${size}px "Instrument Sans Variable", system-ui, sans-serif`;
    const text = ctx.measureText(long).width < w - 26 ? long : 'Tap',
      wide = ctx.measureText(text).width + 20;
    ctx.fillStyle = 'rgba(18,20,24,0.86)';
    ctx.beginPath();
    ctx.roundRect(x + w / 2 - wide / 2, y + h / 2 - size, wide, size * 2, size);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
  }
  if (g.kind === 'thumbnail') {
    const [x, y, w, h] = at(timeStamp(d)),
      pad = Math.min(w, h) * 0.18;
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.beginPath();
    ctx.roundRect(x + pad, y + pad, w - pad * 2, h - pad * 2, h * 0.08);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 ${h * 0.4}px "Instrument Sans Variable", system-ui, sans-serif`;
    ctx.fillText('12:34', x + w / 2, y + h / 2 + 1);
  }
  if (g.kind === 'icon') {
    const [x, y, w, h] = at({ x: 0, y: 0, width: d.width, height: d.height });
    twice(() => {
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 1, w - 2, h - 2, w * 0.14);
      ctx.stroke();
    });
  }
  ctx.restore();
  ctx.lineWidth = 1;
  ctx.strokeStyle = c.line;
}

/** The eraser shows what it will leave behind: blank paper on the scan, the canvas elsewhere. */
function eraserLook(d: TrueStrokeDocument): string {
  const l = d.layers.find((q) => q.id === d.activeLayer);
  if (l?.role === 'prepared' && d.scan) return paperOf(d.scan);
  return d.background === 'transparent' ? '#ffffff' : d.background;
}

function drawGrid(ctx: Ctx, d: TrueStrokeDocument, v: Viewport, dpr: number): void {
  let step = 10;
  while (step * v.zoom < 14) step *= step % 3 === 0 ? 10 / 3 : 5;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = 'rgba(90,150,180,0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = step; x < d.width; x += step) {
    const sx = Math.round(v.x + x * v.zoom) + 0.5;
    ctx.moveTo(sx, v.y);
    ctx.lineTo(sx, v.y + d.height * v.zoom);
  }
  for (let y = step; y < d.height; y += step) {
    const sy = Math.round(v.y + y * v.zoom) + 0.5;
    ctx.moveTo(v.x, sy);
    ctx.lineTo(v.x + d.width * v.zoom, sy);
  }
  ctx.stroke();
}

export const HANDLE = 4;
export const ROTATE_GAP = 22;
/** Space between the artwork and its selection frame, so handles never sit on a thin line. */
export const FRAME = 7;
/** Side handles are left out where the frame is too small to tell them apart. */
export const showHandle = (fx: number, fy: number, w: number, h: number): boolean =>
  (fx !== 0.5 && fy !== 0.5) || (Math.min(w, h) > 30 && (fx === 0.5 ? w : h) > 44);
/** The eight resize handles, as fractions of the selection box. */
export const HANDLES = [
  [0, 0],
  [0.5, 0],
  [1, 0],
  [1, 0.5],
  [1, 1],
  [0.5, 1],
  [0, 1],
  [0, 0.5],
] as const;

export function selectionBox(): Rect | null {
  const { live } = useEditor.getState();
  return unionBounds(selectedObjects().map((o) => objectBounds(live?.get(o.id) ?? o)));
}

function drawSelection(ctx: Ctx, v: Viewport, dpr: number, c: Colors, overlay: Overlay): void {
  const s = useEditor.getState();
  const chosen = selectedObjects().map((o) => s.live?.get(o.id) ?? o);
  if (chosen.length) {
    ctx.save();
    ctx.setTransform(v.zoom * dpr, 0, 0, v.zoom * dpr, v.x * dpr, v.y * dpr);
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 1;
    // On a coloured picture the mark has to show on every colour: white with a dark rim.
    const bold = s.tool === 'fill';
    const marks: readonly (readonly [string, number])[] = bold
        ? [
            ['#10131a', 6],
            ['#ffffff', 3],
          ]
        : [[c.accentInk, 1.5]],
      some = chosen.slice(0, 1500).map((o) => {
        const line = new Path2D();
        if (o.kind === 'shape') line.addPath(shapeOf(o).path);
        else
          for (const p of o.paths) {
            const f = flatOf(p);
            line.moveTo(f[0]!, f[1]!);
            for (let i = 3; i < f.length; i += 3) line.lineTo(f[i]!, f[i + 1]!);
            if (p.closed) line.closePath();
          }
        return line;
      });
    // One colour after the other, so that the mark runs around all shapes of a letter and not through it.
    for (const [color, width] of marks) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width / v.zoom;
      for (const line of some) ctx.stroke(line);
    }
    if (bold && pickedPieces().length) for (const o of chosen) drawObject(ctx, o);
    ctx.restore();
  }
  ctx.lineWidth = 1;
  const square = (x: number, y: number, r: number, fill: string) => {
    ctx.fillStyle = fill;
    ctx.strokeStyle = c.accentInk;
    ctx.fillRect(Math.round(x) - r, Math.round(y) - r, r * 2 + 1, r * 2 + 1);
    ctx.strokeRect(Math.round(x) - r + 0.5, Math.round(y) - r + 0.5, r * 2, r * 2);
  };
  if (s.tool === 'node') {
    const o = chosen[0];
    if (o && chosen.length === 1)
      o.paths.forEach((p, pi) =>
        p.nodes.forEach((n, ni) => {
          const x = n.x * v.zoom + v.x,
            y = n.y * v.zoom + v.y;
          const picked = s.nodes.some((r) => r.path === pi && r.node === ni);
          if (picked)
            for (const [hx, hy] of [
              [n.inX, n.inY],
              [n.outX, n.outY],
            ] as const) {
              if (!hx && !hy) continue;
              const ex = x + hx * v.zoom,
                ey = y + hy * v.zoom;
              ctx.strokeStyle = c.accentInk;
              ctx.beginPath();
              ctx.moveTo(x, y);
              ctx.lineTo(ex, ey);
              ctx.stroke();
              ctx.beginPath();
              ctx.arc(ex, ey, 3.5, 0, 7);
              ctx.fillStyle = c.accentInk;
              ctx.fill();
            }
          if (n.corner) square(x, y, picked ? 4 : 3, picked ? c.accentInk : '#ffffff');
          else {
            ctx.beginPath();
            ctx.arc(x, y, picked ? 4.5 : 3.5, 0, 7);
            ctx.fillStyle = picked ? c.accentInk : '#ffffff';
            ctx.strokeStyle = c.accentInk;
            ctx.fill();
            ctx.stroke();
          }
        }),
      );
  } else if (chosen.length && (s.tool === 'select' || (s.tool === 'fill' && easyOn() && pickedPieces().length > 0))) {
    const b = selectionBox();
    if (b) {
      const x = b.x * v.zoom + v.x - FRAME,
        y = b.y * v.zoom + v.y - FRAME,
        w = b.width * v.zoom + FRAME * 2,
        h = b.height * v.zoom + FRAME * 2;
      ctx.strokeStyle = c.accentInk;
      ctx.globalAlpha = 0.7;
      ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w), Math.round(h));
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.moveTo(x + w / 2, y);
      ctx.lineTo(x + w / 2, y - ROTATE_GAP);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x + w / 2, y - ROTATE_GAP, 4.5, 0, 7);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.stroke();
      for (const [fx, fy] of HANDLES) if (showHandle(fx, fy, w, h)) square(x + w * fx, y + h * fy, HANDLE, '#ffffff');
    }
  }
  if (overlay.marquee) {
    const m = overlay.marquee,
      x = m.x * v.zoom + v.x,
      y = m.y * v.zoom + v.y;
    ctx.fillStyle = c.accent;
    ctx.globalAlpha = 0.14;
    ctx.fillRect(x, y, m.width * v.zoom, m.height * v.zoom);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = c.accentInk;
    ctx.strokeRect(x, y, m.width * v.zoom, m.height * v.zoom);
  }
  if (overlay.lasso && overlay.lasso.length > 1) {
    ctx.beginPath();
    overlay.lasso.forEach((p, i) => {
      const x = p.x * v.zoom + v.x,
        y = p.y * v.zoom + v.y;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.closePath();
    ctx.fillStyle = c.accent;
    ctx.globalAlpha = 0.14;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = c.accentInk;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (overlay.brush) {
    const { x, y, r } = overlay.brush,
      q = Math.max(1.5, r * v.zoom);
    ctx.beginPath();
    ctx.arc(x, y, q, 0, 7);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(20,20,20,0.9)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}
