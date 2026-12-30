import type { VectorLayer } from '../document/document';
import type { Rect } from '../types';
import type { VectorObject } from './object';
import { flatOf, objectBounds } from './object';

/** Lines and depth around a filled shape, drawn under it. */
export interface Trim {
  /** A band of one colour around the outside, in document pixels. */
  outline?: { color: string; width: number };
  /** A solid block that runs away from the shape, like cut-out letters standing up. */
  block?: { color: string; x: number; y: number; /** A dark line around the block and the shape. */ edge?: { color: string; width: number } };
}

/** One layer to lay under an object: its own curves, or loose loops, filled and grown by `grow` on every side. */
export interface Band {
  color: string;
  grow: number;
  /** Loops of flat [x, y, ...] points for the non-zero rule; null means the object's own shape. */
  loops: number[][] | null;
}

/** The space a shape sweeps through on its way to (dx, dy). */
export function sweep(o: VectorObject, dx: number, dy: number): number[][] {
  const out: number[][] = [];
  for (const p of o.paths) {
    const f = flatOf(p),
      n = f.length / 3;
    if (n < 2) continue;
    for (let i = 0; i < n; i++) {
      const a = i * 3,
        b = ((i + 1) % n) * 3,
        ax = f[a]!,
        ay = f[a + 1]!,
        bx = f[b]!,
        by = f[b + 1]!,
        side = (bx - ax) * dy - (by - ay) * dx;
      if (Math.abs(side) < 1e-6) continue;
      // All loops turn the same way, so overlapping ones never cancel out.
      out.push(side > 0 ? [ax, ay, bx, by, bx + dx, by + dy, ax + dx, ay + dy] : [bx, by, ax, ay, ax + dx, ay + dy, bx + dx, by + dy]);
    }
  }
  return out;
}

const bands = new WeakMap<VectorObject, Band[]>();
/** What lies under an object, lowest first. */
export function bandsOf(o: VectorObject): Band[] {
  let list = bands.get(o);
  if (list) return list;
  list = [];
  const { outline, block } = o.trim ?? {},
    grow = outline && outline.width > 0 ? outline.width : 0;
  if (o.kind === 'shape') {
    if (block && (block.x || block.y)) {
      const way = sweep(o, block.x, block.y),
        { edge } = block;
      if (edge && edge.width > 0)
        list.push({ color: edge.color, grow: grow + edge.width, loops: way }, { color: edge.color, grow: grow + edge.width, loops: null });
      list.push({ color: block.color, grow, loops: way }, { color: block.color, grow, loops: null });
    }
    if (grow) list.push({ color: outline!.color, grow, loops: null });
  }
  bands.set(o, list);
  return list;
}

/** An even edge around everything on a layer together, like a sticker's. */
export interface LayerEdge {
  color: string;
  width: number;
  /** How far the edge reaches down, so that everything stands on a thick base. */
  drop?: number;
  /** A second line around the first. */
  outer?: { color: string; width: number };
}
/** The strokes that make up a layer's edge, lowest first: each covers the whole layer, moved down by `dy`. */
export function edgePasses(e: LayerEdge): { color: string; width: number; dy: number }[] {
  const down = (color: string, width: number) => {
    const n = e.drop && e.drop > 0 ? Math.max(1, Math.ceil(e.drop / Math.max(1, width * 0.7))) : 0;
    return Array.from({ length: n + 1 }, (_, i) => ({ color, width, dy: n ? (e.drop! * (n - i)) / n : 0 }));
  };
  return [...(e.outer && e.outer.width > 0 ? down(e.outer.color, e.width + e.outer.width) : []), ...down(e.color, e.width)];
}
export const edgeOf = (l: VectorLayer): LayerEdge | null => (l.edge && l.edge.width > 0 ? l.edge : null);

/** How far the trim reaches beyond the shape, for bounds. */
export function trimReach(o: VectorObject): { left: number; top: number; right: number; bottom: number } {
  const g = (o.trim?.outline?.width ?? 0) + (o.trim?.block?.edge?.width ?? 0),
    x = o.trim?.block?.x ?? 0,
    y = o.trim?.block?.y ?? 0;
  return { left: g + Math.max(0, -x), top: g + Math.max(0, -y), right: g + Math.max(0, x), bottom: g + Math.max(0, y) };
}
/** Everything an object covers, trim included. */
export function fullBounds(o: VectorObject): Rect | null {
  const b = objectBounds(o);
  if (!b || !o.trim) return b;
  const r = trimReach(o);
  return { x: b.x - r.left, y: b.y - r.top, width: b.width + r.left + r.right, height: b.height + r.top + r.bottom };
}
