import type { Rgb } from '../image/ink';
import { fromHex, toHex } from '../image/ink';
import { clamp } from '../math';
import type { VectorObject } from '../vector/object';
import { shapeArea } from './regions';

/** How far a tap on traced artwork reaches: one shape, all shades of a letter, its word, its line, or one colour everywhere. */
export type Reach = 'shape' | 'part' | 'word' | 'line' | 'colour';

/** Lightness, strength and hue as the eye sees them (OKLCH). */
function toSeen(hex: string): { l: number; c: number; h: number } {
  const [r, g, b] = fromHex(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as Rgb,
    x = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
    y = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
    z = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b),
    l = 0.2104542553 * x + 0.793617785 * y - 0.0040720468 * z,
    p = 1.9779984951 * x - 2.428592205 * y + 0.4505937099 * z,
    q = 0.0259040371 * x + 0.7827717662 * y - 0.808675766 * z;
  return { l, c: Math.hypot(p, q), h: Math.atan2(q, p) };
}
function toLight(l: number, c: number, h: number): Rgb {
  const p = c * Math.cos(h),
    q = c * Math.sin(h),
    x = (l + 0.3963377774 * p + 0.2158037573 * q) ** 3,
    y = (l - 0.1055613458 * p - 0.0638541728 * q) ** 3,
    z = (l - 0.0894841775 * p - 1.291485548 * q) ** 3;
  return [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ];
}
function fromSeen(l: number, c: number, h: number): string {
  let rgb = toLight(l, c, h);
  // Colours no screen can show get weaker, not lighter or darker.
  for (let i = 0; i < 24 && rgb.some((v) => v < -0.002 || v > 1.002); i++) {
    c *= 0.88;
    rgb = toLight(l, c, h);
  }
  return toHex(rgb.map((v) => 255 * (v <= 0.0031308 ? 12.92 * Math.max(0, v) : 1.055 * v ** (1 / 2.4) - 0.055)) as Rgb);
}

/** What a shade becomes when the main colour beside it changes: as much lighter or darker, and as strong, as it was. */
export function shadeLike(shade: string, main: string, to: string): string {
  if (shade === main) return to;
  const s = toSeen(shade),
    m = toSeen(main),
    t = toSeen(to);
  // Shares of the room there is towards white or black, so that the shine on a dark letter still shines.
  const l = s.l > m.l ? t.l + ((s.l - m.l) / Math.max(0.02, 1 - m.l)) * (1 - t.l) : t.l * (s.l / Math.max(0.02, m.l)),
    grey = m.c < 0.03;
  let turn = s.h - m.h;
  turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));
  return fromSeen(clamp(l, 0, 1), t.c * (grey ? 1 : clamp(s.c / m.c, 0, 1.4)), t.h + (grey || s.c < 0.03 ? 0 : clamp(turn, -0.6, 0.6) * 0.6));
}

/** The edge that runs around all letters is the first part of its picture. */
export const isFrame = (o: VectorObject): boolean => !!o.group && /-0$/.test(o.group.part);

/** Everything that goes with a shape. */
export function piecesLike(list: VectorObject[], o: VectorObject, reach: Reach): VectorObject[] {
  const g = o.group;
  if (reach === 'shape' || (!g && reach !== 'colour')) return [o];
  if (reach === 'colour') return list.filter((q) => q.color === o.color && !!q.group === !!g);
  const key = reach === 'part' || !g![reach] ? 'part' : reach;
  return list.filter((q) => q.group?.[key] === g![key]);
}

/** The colour that covers most of some shapes. */
export function mainColor(list: VectorObject[]): string {
  const size = new Map<string, number>();
  for (const o of list) size.set(o.color, (size.get(o.color) ?? 0) + Math.abs(shapeArea(o)));
  return [...size].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '#000000';
}

/**
 * New colours for some shapes of traced artwork: the main colour of each part becomes `to` and its light and dark shades
 * follow. What a letter holds of the edge's colour, such as its eye, stays as it is. Returns the colours by shape id.
 */
export function recolour(list: VectorObject[], to: string, all: VectorObject[] = list): Map<string, string> {
  const parts = new Map<string, VectorObject[]>(),
    edge = new Set(all.filter(isFrame).map((o) => o.color)),
    out = new Map<string, string>();
  for (const o of list) {
    const key = o.group?.part ?? o.id;
    parts.set(key, [...(parts.get(key) ?? []), o]);
  }
  const art = (some: VectorObject[]) => {
      const own = some.filter((o) => isFrame(o) || !edge.has(o.color));
      return own.length ? own : some;
    },
    of = (from: VectorObject[], key: 'line' | 'word', o: VectorObject) => art(from.filter((q) => q.group?.[key] === o.group![key]));
  const known = new Map<string, string>(),
    mainOf = (from: VectorObject[], key: 'line' | 'word', o: VectorObject) => {
      const id = `${from === list}${o.group![key]}`;
      if (!known.has(id)) known.set(id, mainColor(of(from, key, o)));
      return known.get(id)!;
    };
  for (const part of parts.values()) {
    const own = art(part),
      size = own.reduce((s, o) => s + Math.abs(shapeArea(o)), 0),
      first = own[0]!,
      // Letters side by side start from the same shade, or a word would come out in two.
      shared = first.group?.line ? [mainOf(list, 'line', first), mainOf(list, 'word', first), mainOf(all, 'line', first)] : [],
      main = shared.find((c) => own.reduce((s, o) => s + (o.color === c ? Math.abs(shapeArea(o)) : 0), 0) > size * 0.1) ?? mainColor(own);
    for (const o of own) out.set(o.id, shadeLike(o.color, main, to));
  }
  return out;
}
