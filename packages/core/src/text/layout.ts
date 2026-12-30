import type { Path, PathNode } from '../stroke/bezier';
import { pathBounds } from '../stroke/bezier';
import type { Matrix, VectorObject } from '../vector/object';
import { createObject, multiply, transformObject, translation, unionBounds } from '../vector/object';

/** Letter shapes of one lettering style, in thousandths of its size. Written by scripts/fonts.py. */
export interface FontData {
  id: string;
  name: string;
  /** Height of a capital. */
  caps: number;
  /** Advance, then one flat list per curve: x, y, handle in, handle out. */
  glyphs: Record<string, [number, ...number[][]]>;
  /** Pairs of letters that stand closer together or further apart. */
  kern: Record<string, number>;
}

export interface TextStyle {
  value: string;
  font: string;
  /** Height of a capital letter, in document pixels before `place`. */
  size: number;
  /** Extra room between letters, in hundredths of the size. */
  spacing: number;
  /** Distance between lines, 1 is close. */
  leading: number;
  align: 'left' | 'center' | 'right';
  /** Bends the line into an arch: 100 is a half circle, below zero it hangs the other way. */
  curve: number;
  /** Radius of a circle to stand on, instead of `curve`; the text's origin is then the circle's centre. */
  ring?: number;
  /** Lean of the letters in degrees. */
  slant: number;
  /** Room it may take; its size then follows from the words. Gone once a size is set by hand. */
  fit?: { width: number; height: number };
  /** Where the text stands: moves, turns and scales done by hand. */
  place: Matrix;
}

export const textStyle = (init: Partial<TextStyle> = {}): TextStyle => ({
  value: 'Your text',
  font: 'anton',
  size: 100,
  spacing: 0,
  leading: 1.25,
  align: 'center',
  curve: 0,
  slant: 0,
  place: [1, 0, 0, 1, 0, 0],
  ...init,
});

export const MAX_TEXT = 300;

/** A letter, or the same one without its accent, or nothing. */
const glyphOf = (f: FontData, ch: string) => f.glyphs[ch] ?? f.glyphs[ch.normalize('NFD')[0]!] ?? null;
/** Characters a lettering style cannot draw. */
export const missingLetters = (value: string, f: FontData): string[] => [...new Set([...value.replace(/\s/g, '')].filter((c) => !glyphOf(f, c)))];

/**
 * Sets text as closed curves. The block is centred on its own origin, so changing the words later keeps its middle
 * (or its left or right edge) where it was.
 */
export function layoutText(t: TextStyle, f: FontData): Path[] {
  const k = t.size / f.caps,
    lean = Math.tan((t.slant * Math.PI) / 180),
    lines = t.value.slice(0, MAX_TEXT).split('\n'),
    step = t.size * t.leading,
    out: Path[] = [];
  lines.forEach((line, row) => {
    const chars = [...line.normalize('NFC')],
      at: number[] = [];
    let x = 0;
    chars.forEach((ch, i) => {
      if (i) x += ((f.kern[chars[i - 1]! + ch] ?? 0) + t.spacing * (f.caps / 100)) * k;
      at.push(x);
      x += (glyphOf(f, ch)?.[0] ?? (ch === ' ' ? 260 : 0)) * k;
    });
    const width = x,
      shift = t.align === 'left' ? 0 : t.align === 'right' ? -width : -width / 2,
      // Letters stand on their baseline; the block's middle is at zero.
      base = t.size / 2 + (row - (lines.length - 1) / 2) * step,
      bend = (Math.max(-100, Math.min(100, t.curve)) / 100) * Math.PI,
      radius = t.ring ? t.ring - (row - (lines.length - 1) / 2) * step : Math.abs(bend) > 0.02 && width > 0 ? width / bend : 0;
    chars.forEach((ch, i) => {
      const g = glyphOf(f, ch);
      if (!g) return;
      const wide = g[0] * k,
        x0 = at[i]! + shift,
        // On an arch each letter turns as a whole, around the middle of its own foot.
        mid = x0 + wide / 2,
        a = radius ? (mid - (shift + width / 2)) / radius : 0,
        middle = t.ring ? 0 : shift + width / 2,
        c = Math.cos(a),
        s = Math.sin(a),
        cx = radius ? middle + Math.sin(a) * radius : mid,
        cy = t.ring ? -radius * c : radius ? base + radius * (1 - c) - radius * (1 - Math.cos(bend / 2)) * 0.5 : base;
      const turn = (px: number, py: number): [number, number] => {
        const dx = px - lean * py;
        return [dx * c - py * s, dx * s + py * c];
      };
      for (const loop of g.slice(1) as number[][]) {
        const nodes: PathNode[] = [];
        for (let j = 0; j + 5 < loop.length; j += 6) {
          const [px, py] = turn(loop[j]! * k - wide / 2, loop[j + 1]! * k),
            [ix, iy] = turn(loop[j + 2]! * k, loop[j + 3]! * k),
            [ox, oy] = turn(loop[j + 4]! * k, loop[j + 5]! * k);
          nodes.push({ x: cx + px, y: cy + py, w: 1, inX: ix, inY: iy, outX: ox, outY: oy, corner: true });
        }
        if (nodes.length) out.push({ nodes, closed: true });
      }
    });
  });
  return out;
}

/** The size at which the words fill the room they have. */
function fitted(t: TextStyle, f: FontData): TextStyle {
  if (!t.fit) return t;
  const b = unionBounds(layoutText(t, f).map((p) => pathBounds(p, false)));
  if (!b || !b.width || !b.height) return t;
  return { ...t, size: t.size * Math.min(t.fit.width / b.width, t.fit.height / b.height) };
}

/** A piece of text as a shape made of its letters. Null when it has nothing to draw. */
export function textObject(style: TextStyle, f: FontData, init: Partial<VectorObject> = {}): VectorObject | null {
  const t = fitted(style, f),
    paths = layoutText(t, f);
  if (!paths.length) return null;
  const o = createObject({ color: '#ffffff', ...init, kind: 'shape', origin: 'text', paths, text: { ...t, place: [1, 0, 0, 1, 0, 0] } });
  return transformObject(o, t.place, false);
}

/** The same text object with other words or settings, standing where it stood. */
export function setText(o: VectorObject, change: Partial<TextStyle>, f: FontData): VectorObject {
  if (!o.text) return o;
  const style: TextStyle = { ...o.text, ...change, place: o.text.place };
  // A size chosen by hand counts for more than the room the words had.
  if (change.size !== undefined) delete style.fit;
  if (change.curve !== undefined && style.ring) {
    // Off the ring, the words stay where they were.
    style.place = multiply(style.place, translation(0, -style.ring - style.size / 2));
    delete style.ring;
  }
  const next = textObject(style, f);
  return next ? { ...o, paths: next.paths, text: next.text! } : o;
}

export const textAt = (x: number, y: number, init: Partial<TextStyle> = {}): TextStyle => textStyle({ ...init, place: translation(x, y) });

/** Height of a capital as it now stands on the page. */
export const capHeight = (t: TextStyle): number => t.size * Math.hypot(t.place[2], t.place[3]);
