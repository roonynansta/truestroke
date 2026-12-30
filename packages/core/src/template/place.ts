import { createId } from '../math';
import type { Rect } from '../types';
import type { TrueStrokeDocument } from '../document/document';
import { patternUnit } from '../fill/paint';
import type { Matrix, VectorObject } from '../vector/object';
import { transformObject, unionBounds } from '../vector/object';
import { fullBounds } from '../vector/trim';

/** The finished artwork of a drawing: colour and lines, without the page behind it and without the raw tracing. */
export function artworkOf(d: TrueStrokeDocument): VectorObject[] {
  const whole = (o: VectorObject) => {
    const b = fullBounds(o);
    return !!b && b.x <= 0 && b.y <= 0 && b.x + b.width >= d.width && b.y + b.height >= d.height;
  };
  return d.layers.flatMap((l) =>
    l.type === 'vector' && l.visible && l.role !== 'extracted'
      ? l.objects
          .filter((o) => o.visible && !((o.origin === 'shape' || o.origin === 'fill') && o.fill && whole(o)))
          .map((o) => (l.opacity < 1 ? { ...o, opacity: o.opacity * l.opacity } : o))
      : [],
  );
}

/** Copies artwork from one page to another so that it fills a box there, keeping its proportions and its patterns' look. */
export function placeInto(objects: VectorObject[], box: Rect, from: { width: number; height: number }, to: { width: number; height: number }): VectorObject[] {
  const b = unionBounds(objects.map(fullBounds));
  if (!b) return [];
  const k = Math.min(box.width / Math.max(b.width, 1), box.height / Math.max(b.height, 1)),
    m: Matrix = [k, 0, 0, k, box.x + box.width / 2 - (b.x + b.width / 2) * k, box.y + box.height / 2 - (b.y + b.height / 2) * k],
    // Pattern steps are measured on the page; they shrink with the drawing.
    step = (k * patternUnit(from.width, from.height)) / patternUnit(to.width, to.height);
  return objects.map((o) => {
    const { raw: _raw, sources: _sources, ...rest } = o,
      q = transformObject(rest, m);
    return {
      ...q,
      id: createId('s'),
      locked: false,
      edited: true,
      ...(q.fill ? { fill: { ...q.fill, scale: Math.min(10, Math.max(0.1, q.fill.scale * step)) } } : {}),
    };
  });
}
