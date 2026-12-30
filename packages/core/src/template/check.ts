import type { Rect } from '../types';
import type { TrueStrokeDocument } from '../document/document';
import { fromHex } from '../image/ink';
import { capHeight } from '../text/layout';
import type { VectorObject } from '../vector/object';
import { objectBounds } from '../vector/object';
import { fullBounds } from '../vector/trim';

/** Widths, in screen pixels, at which people really meet these pictures. */
export const SHOWN_AT = {
  thumbnail: [
    { name: 'Phone, home page', width: 340 },
    { name: 'Beside another video', width: 168 },
    { name: 'Search on a phone', width: 120 },
  ],
  picture: [
    { name: 'Game page', width: 340 },
    { name: 'Small', width: 160 },
  ],
  icon: [
    { name: 'Game list', width: 150 },
    { name: 'Small', width: 64 },
  ],
  logo: [
    { name: 'Page header', width: 240 },
    { name: 'Small', width: 120 },
  ],
} as const;

/** The corner of a thumbnail that the running time covers, with a little room. */
export const timeStamp = (d: { width: number; height: number }): Rect => ({
  x: d.width * 0.84,
  y: d.height * 0.86,
  width: d.width * 0.16,
  height: d.height * 0.14,
});

export interface PageNote {
  kind: 'small' | 'crowded' | 'corner' | 'edge' | 'contrast';
  text: string;
  /** What it is about. */
  ids: string[];
}

const light = (c: readonly number[]): number => {
  const [r, g, b] = c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** 1 (the same) to 21 (black on white). */
export function contrast(a: readonly number[], b: readonly number[]): number {
  const x = light(a),
    y = light(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const meets = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const quote = (o: VectorObject) => `“${o.text!.value.replace(/\s+/g, ' ').trim().slice(0, 24)}”`;

/**
 * Looks for what people most often get wrong on a thumbnail or an icon. `behind` gives the usual colour of the page
 * around an object when no lettering is drawn.
 */
export function checkPage(d: TrueStrokeDocument, behind: (o: VectorObject) => readonly number[] | null): PageNote[] {
  const kind = d.guide?.kind;
  if (!kind || kind === 'logo') return [];
  const out: PageNote[] = [],
    texts = d.layers.flatMap((l) => (l.type === 'vector' && l.visible ? l.objects.filter((o) => o.visible && o.text) : [])),
    // The size at which words still have to read.
    screen = kind === 'icon' ? 110 : 168,
    words = texts.reduce((s, o) => s + o.text!.value.split(/\s+/).filter(Boolean).length, 0),
    most = kind === 'icon' ? 3 : 6,
    name = (list: VectorObject[]) => (list.length > 2 ? `${list.length} pieces of text` : list.map(quote).join(' and ')),
    add = (kind: PageNote['kind'], list: VectorObject[], text: (n: string, many: boolean) => string) => {
      if (list.length) out.push({ kind, ids: list.map((o) => o.id), text: text(name(list), list.length > 1) });
    };
  add(
    'small',
    texts.filter((o) => (capHeight(o.text!) * screen) / d.width < 7),
    (n, many) => `${n} ${many ? 'are' : 'is'} too small to read on a phone. Make ${many ? 'them' : 'it'} bigger or take ${many ? 'them' : 'it'} out.`,
  );
  if (words > most) out.push({ kind: 'crowded', ids: texts.map((o) => o.id), text: `${words} words is a lot at this size. Try ${most} or fewer.` });
  if (kind === 'thumbnail') {
    const stamp = timeStamp(d);
    add(
      'corner',
      texts.filter((o) => meets(objectBounds(o)!, stamp)),
      (n) => `The running time will cover part of ${n}. Keep the bottom right corner free.`,
    );
  }
  add(
    'edge',
    texts.filter((o) => {
      const b = fullBounds(o)!,
        m = Math.min(d.width, d.height) * 0.015;
      return b.x < m || b.y < m || b.x + b.width > d.width - m || b.y + b.height > d.height - m;
    }),
    (n, many) => `${n} ${many ? 'touch' : 'touches'} the edge and may be cut off.`,
  );
  add(
    'contrast',
    texts.filter((o) => {
      const edge = o.trim?.outline,
        near = edge && edge.width >= capHeight(o.text!) * 0.035 ? fromHex(edge.color) : behind(o);
      return !!near && contrast(fromHex(o.color), near) < 2.6;
    }),
    (n, many) => `${n} ${many ? 'are' : 'is'} close in colour to what is around ${many ? 'them' : 'it'}. Add an outline or change the colour.`,
  );
  return out;
}
