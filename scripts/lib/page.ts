import { readFileSync } from 'node:fs';
import type { Canvas } from '@napi-rs/canvas';
import { createCanvas, Path2D } from '@napi-rs/canvas';
import type { FontData, TrueStrokeDocument, VectorObject } from '@truestroke/core';
import { averageWidth, bandsOf, edgeOf, edgePasses, hasVariableWidth, isPainted, paintFill, pathData, strokeOutline } from '@truestroke/core';

const kept = new Map<string, FontData>();
/** The lettering the app ships. */
export function fontOf(id: string): FontData {
  let f = kept.get(id);
  if (!f) kept.set(id, (f = JSON.parse(readFileSync(new URL(`../../apps/studio/public/fonts/${id}.json`, import.meta.url), 'utf8')) as FontData));
  return f;
}
const loops = (list: number[][]) =>
  new Path2D(list.map((l) => `M${l.reduce((s, v, i) => s + (i && i % 2 === 0 ? 'L' : i ? ' ' : '') + v.toFixed(2), '')}Z`).join(''));
type G = ReturnType<Canvas['getContext']>;
function grown(g: G, p: Path2D, rule: 'evenodd' | 'nonzero', color: string, grow: number): void {
  g.fillStyle = color;
  g.fill(p, rule);
  if (grow <= 0) return;
  g.strokeStyle = color;
  g.lineWidth = grow * 2;
  g.lineJoin = g.lineCap = 'round';
  g.stroke(p);
}

/** Draws a finished page without a browser, the way the app does. */
export function drawPage(d: TrueStrokeDocument, k: number, spots = false): Canvas {
  const c = createCanvas(Math.round(d.width * k), Math.round(d.height * k)),
    g = c.getContext('2d');
  if (d.background !== 'transparent') {
    g.fillStyle = d.background;
    g.fillRect(0, 0, c.width, c.height);
  }
  g.scale(k, k);
  const form = (o: VectorObject): [Path2D, 'evenodd' | 'nonzero' | null] =>
    o.kind === 'shape'
      ? [new Path2D(o.paths.map(pathData).join('')), 'evenodd']
      : o.paths.some(hasVariableWidth)
        ? [loops(o.paths.flatMap(strokeOutline)), 'nonzero']
        : [new Path2D(o.paths.map(pathData).join('')), null];
  for (const l of d.layers) {
    if (!l.visible || l.type !== 'vector') continue;
    const seen = l.objects.filter((o) => o.visible),
      edge = edgeOf(l);
    for (const pass of edge ? edgePasses(edge) : []) {
      g.save();
      g.translate(0, pass.dy);
      for (const o of seen) {
        const [p, rule] = form(o);
        if (rule) grown(g, p, rule, pass.color, pass.width);
        else {
          g.strokeStyle = pass.color;
          g.lineWidth = averageWidth(o) + pass.width * 2;
          g.lineJoin = g.lineCap = 'round';
          g.stroke(p);
        }
        for (const b of bandsOf(o)) grown(g, b.loops ? loops(b.loops) : p, b.loops ? 'nonzero' : 'evenodd', pass.color, b.grow + pass.width);
      }
      g.restore();
    }
    for (const o of seen) {
      const [p, rule] = form(o);
      g.globalAlpha = o.opacity * l.opacity;
      for (const b of bandsOf(o)) grown(g, b.loops ? loops(b.loops) : p, b.loops ? 'nonzero' : 'evenodd', b.color, b.grow);
      if (isPainted(o, d.light)) {
        const q = paintFill(o, d.light ?? null, d, k)!,
          t = createCanvas(q.raster.width, q.raster.height),
          e = t.getContext('2d'),
          im = e.createImageData(t.width, t.height);
        im.data.set(q.raster.data);
        e.putImageData(im, 0, 0);
        g.save();
        g.clip(p, 'evenodd');
        g.drawImage(t, q.box.x, q.box.y, q.box.width, q.box.height);
        g.restore();
      } else if (rule) grown(g, p, rule, o.color, 0);
      else {
        g.strokeStyle = o.color;
        g.lineWidth = averageWidth(o);
        g.lineJoin = g.lineCap = 'round';
        g.stroke(p);
      }
      g.globalAlpha = 1;
    }
  }
  if (spots)
    for (const s of d.guide?.spots ?? []) {
      g.strokeStyle = '#ff00ff';
      g.lineWidth = 2 / k;
      g.setLineDash([10 / k, 8 / k]);
      g.strokeRect(s.x, s.y, s.width, s.height);
    }
  return c;
}
