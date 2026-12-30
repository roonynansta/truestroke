import { MATERIALS } from '../fill/style';
import type { Material } from '../fill/style';
import type { Path, PathNode } from '../stroke/bezier';
import { FONTS } from '../text/fonts';

/**
 * The template file: one JSON object that anyone can write by hand or save from the app.
 *
 * Places are in hundredths of the page: `x` and `width` of its width, `y` and `height` of its height. Everything else
 * that has a length (thickness, radius, depth, letter size) is in hundredths of the page's height.
 */
export const TEMPLATE_FORMAT = 'truestroke-template';
export const TEMPLATE_VERSION = 1;
/** Nobody needs more, and a file from a stranger must not be able to stall the page. */
export const TEMPLATE_LIMITS = { bytes: 400_000, parts: 150, points: 6000, text: 60, name: 32, about: 90, spots: 6 } as const;

export const TEMPLATE_KINDS = ['thumbnail', 'icon', 'logo'] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];
/** Colours a template can name instead of spelling out, so that it follows the chosen set. */
export const COLOUR_NAMES = ['back', 'deep', 'word', 'pop', 'low', 'ink'] as const;
export const TEMPLATE_SHAPES = [
  'page',
  'box',
  'ellipse',
  'circle',
  'polygon',
  'rays',
  'star',
  'shield',
  'ribbon',
  'ribbon-tails',
  'bolt',
  'arrow',
  'path',
] as const;
export type TemplateShape = (typeof TEMPLATE_SHAPES)[number];

export interface TemplateEdge {
  outline?: { color: string; width: number };
  block?: { color: string; x: number; y: number; edge?: { color: string; width: number } };
}
export interface TemplateBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface TemplatePart extends TemplateEdge, Partial<TemplateBox> {
  shape?: TemplateShape;
  text?: string;
  front?: boolean;
  color: string;
  color2?: string;
  look?: Material;
  scale?: number;
  angle?: number;
  raise?: number;
  shine?: number;
  opacity?: number;
  // Shapes
  size?: number;
  round?: number;
  points?: [number, number][];
  inside?: [number, number][];
  count?: number;
  turn?: number;
  inner?: number;
  d?: string;
  line?: number;
  // Words
  font?: string;
  align?: 'left' | 'center' | 'right';
  slant?: number;
  curve?: number;
  spacing?: number;
  leading?: number;
  ring?: number;
}
export interface Template {
  id: string;
  name: string;
  about: string;
  author: string;
  kind: TemplateKind;
  palette: string;
  clear: boolean;
  parts: TemplatePart[];
  spots: TemplateBox[];
}

type Json = Record<string, unknown>;
const TOP = ['format', 'version', 'id', 'name', 'about', 'author', 'kind', 'colours', 'clear', 'parts', 'spots'];
const PAINT = ['color', 'color2', 'look', 'scale', 'angle', 'raise', 'shine', 'opacity', 'outline', 'block', 'front'];
const PLACE = ['x', 'y', 'width', 'height'];
/** What each kind of part understands, besides its paint. */
const KEYS: Record<TemplateShape | 'text', { needs: string[]; may: string[] }> = {
  page: { needs: [], may: [] },
  box: { needs: PLACE, may: ['round'] },
  ellipse: { needs: PLACE, may: [] },
  circle: { needs: ['x', 'y', 'size'], may: [] },
  polygon: { needs: ['points'], may: [] },
  rays: { needs: ['x', 'y', 'count'], may: ['turn', 'size', 'inside'] },
  star: { needs: ['x', 'y', 'size'], may: ['count', 'inner', 'turn'] },
  shield: { needs: PLACE, may: [] },
  ribbon: { needs: PLACE, may: [] },
  'ribbon-tails': { needs: PLACE, may: [] },
  bolt: { needs: ['x', 'width'], may: [] },
  arrow: { needs: PLACE, may: [] },
  path: { needs: ['d'], may: ['line'] },
  text: { needs: PLACE, may: ['font', 'align', 'slant', 'curve', 'spacing', 'leading', 'ring', 'size'] },
};
/** Smallest and largest value of each number. */
const RANGE: Record<string, [number, number]> = {
  x: [-60, 160],
  y: [-60, 160],
  width: [0, 200],
  height: [0, 200],
  size: [0.2, 300],
  round: [0, 100],
  count: [2, 60],
  turn: [-360, 360],
  inner: [0.05, 0.95],
  scale: [0.2, 5],
  angle: [-360, 360],
  raise: [0, 1],
  shine: [0, 1],
  opacity: [0.02, 1],
  line: [0.05, 30],
  slant: [-30, 30],
  curve: [-100, 100],
  spacing: [-20, 100],
  leading: [0.6, 3],
  ring: [2, 100],
};

/** The known word nearest to a misspelt one. */
export function closest(word: string, list: readonly string[]): string | null {
  const far = (a: string, b: string): number => {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length]!;
  };
  const best = list.map((w) => [far(word.toLowerCase(), w), w] as const).sort((a, b) => a[0] - b[0])[0];
  return best && best[0] <= Math.max(1, word.length * 0.4) ? best[1] : null;
}

/**
 * Reads a template file. Everything wrong with it comes back at once, in words that say where to look; a template comes
 * back only when nothing is.
 */
export function readTemplate(source: string | unknown): { template: Template | null; problems: string[] } {
  const problems: string[] = [],
    bad = (where: string, what: string) => {
      if (problems.length < 40) problems.push(where ? `${where}: ${what}` : what);
    };
  let raw: unknown = source;
  if (typeof source === 'string') {
    if (source.length > TEMPLATE_LIMITS.bytes) return { template: null, problems: ['The file is too large for a template.'] };
    try {
      raw = JSON.parse(source);
    } catch (e) {
      return { template: null, problems: [`This is not a JSON file, or it has a typing mistake. ${e instanceof Error ? e.message : ''}`.trim()] };
    }
  }
  const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!isObject(raw) || raw.format !== TEMPLATE_FORMAT)
    return { template: null, problems: [`This is not a TrueStroke template. It should begin with "format": "${TEMPLATE_FORMAT}".`] };
  if (raw.version !== TEMPLATE_VERSION)
    return { template: null, problems: [`"version" should be ${TEMPLATE_VERSION}. A newer file needs a newer TrueStroke.`] };
  const unknown = (o: Json, known: readonly string[], where: string) => {
    for (const k of Object.keys(o))
      if (!known.includes(k)) {
        const near = closest(k, known);
        bad(where, `"${k.slice(0, 30)}" is not known here.${near ? ` Did you mean "${near}"?` : ''}`);
      }
  };
  const words = (o: Json, k: string, where: string, most: number): string => {
    const v = o[k];
    if (typeof v !== 'string' || !v.trim()) bad(where, `"${k}" is missing.`);
    else if (v.length > most) bad(where, `"${k}" is longer than ${most} characters.`);
    // Control characters and the marks that turn text around have no place in a name.
    else if (/[\u0000-\u0009\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(v)) bad(where, `"${k}" holds characters that cannot be shown.`);
    else return v;
    return '';
  };
  const one = <T extends string>(o: Json, k: string, list: readonly T[], where: string, fallback: T): T => {
    const v = o[k];
    if (v === undefined) return fallback;
    if (list.includes(v as T)) return v as T;
    const near = typeof v === 'string' ? closest(v, list) : null;
    bad(where, `"${k}" cannot be ${JSON.stringify(v)?.slice(0, 40)}. ${near ? `Did you mean "${near}"?` : `Choose one of: ${list.join(', ')}.`}`);
    return fallback;
  };
  const number = (o: Json, k: string, where: string): number | undefined => {
    const v = o[k];
    if (v === undefined) return undefined;
    const [lo, hi] = RANGE[k]!;
    if (typeof v !== 'number' || !Number.isFinite(v)) bad(where, `"${k}" should be a number.`);
    else if (v < lo || v > hi) bad(where, `"${k}" is ${v}, and should be from ${lo} to ${hi}.`);
    else return v;
    return undefined;
  };
  const colour = (o: Json, k: string, where: string, needed = false): string | undefined => {
    const v = o[k];
    if (v === undefined) {
      if (needed) bad(where, `"${k}" is missing.`);
      return undefined;
    }
    if (typeof v === 'string' && (/^#[0-9a-f]{6}$/i.test(v) || (COLOUR_NAMES as readonly string[]).includes(v))) return v;
    bad(where, `"${k}" should be a colour like "#ff8800", or one of: ${COLOUR_NAMES.join(', ')}.`);
    return undefined;
  };
  const length = (o: Json, k: string, lo: number, hi: number, where: string): number => {
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi) return v;
    bad(where, `"${k}" should be a number from ${lo} to ${hi}.`);
    return 0;
  };
  const corners = (v: unknown, k: string, where: string): [number, number][] | undefined => {
    if (v === undefined) return undefined;
    if (
      Array.isArray(v) &&
      v.length >= 3 &&
      v.length <= 400 &&
      v.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && n >= -100 && n <= 200))
    )
      return v as [number, number][];
    bad(where, `"${k}" should be a list of at least three [x, y] pairs.`);
    return undefined;
  };

  unknown(raw, TOP, '');
  const id = words(raw, 'id', '', 40);
  if (id && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) bad('', '"id" may hold small letters, digits and single dashes only, such as "big-words".');
  const kind = one(raw, 'kind', TEMPLATE_KINDS, '', 'thumbnail');
  if (raw.kind === undefined) bad('', `"kind" is missing. Choose one of: ${TEMPLATE_KINDS.join(', ')}.`);
  if (raw.clear !== undefined && typeof raw.clear !== 'boolean') bad('', '"clear" should be true or false.');

  const parts: TemplatePart[] = [];
  let points = 0;
  if (!Array.isArray(raw.parts) || !raw.parts.length) bad('', '"parts" should be a list with at least one part.');
  else if (raw.parts.length > TEMPLATE_LIMITS.parts) bad('', `"parts" holds ${raw.parts.length} parts. ${TEMPLATE_LIMITS.parts} is the most.`);
  else
    raw.parts.forEach((o: unknown, i) => {
      const where = `Part ${i + 1}`;
      if (!isObject(o)) return bad(where, 'should be an object in curly brackets.');
      const isText = o.text !== undefined;
      if (isText && o.shape !== undefined) return bad(where, 'has both "text" and "shape". Make them two parts.');
      if (!isText && o.shape === undefined) return bad(where, 'needs a "shape" or a "text".');
      const shape = isText ? undefined : one(o, 'shape', TEMPLATE_SHAPES, where, 'box'),
        keys = KEYS[shape ?? 'text'];
      if (!isText && shape !== o.shape) return;
      unknown(o, [isText ? 'text' : 'shape', ...keys.needs, ...keys.may, ...PAINT], where);
      for (const k of keys.needs)
        if (o[k] === undefined && !(isText && o.ring !== undefined && (k === 'width' || k === 'height'))) bad(where, `"${k}" is missing.`);
      const part: TemplatePart = { color: colour(o, 'color', where, true) ?? '#000000' };
      if (shape) part.shape = shape;
      else {
        part.text = words(o, 'text', where, TEMPLATE_LIMITS.text);
        part.font = one(
          o,
          'font',
          FONTS.map((f) => f.id),
          where,
          'anton',
        );
        part.align = one(o, 'align', ['left', 'center', 'right'] as const, where, 'center');
        if (o.ring !== undefined && o.size === undefined) bad(where, 'words on a ring need a "size".');
      }
      const color2 = colour(o, 'color2', where);
      if (color2) part.color2 = color2;
      if (o.look !== undefined)
        part.look = one(
          o,
          'look',
          MATERIALS.map((m) => m.id),
          where,
          'flat',
        );
      if (o.front !== undefined) {
        if (typeof o.front === 'boolean') part.front = o.front;
        else bad(where, '"front" should be true or false.');
      }
      for (const k of Object.keys(RANGE) as (keyof TemplatePart)[]) {
        const v = [...keys.needs, ...keys.may, ...PAINT].includes(k) ? number(o, k, where) : undefined;
        if (v !== undefined) (part as unknown as Json)[k] = v;
      }
      if (o.outline !== undefined) {
        if (!isObject(o.outline)) bad(where, '"outline" should look like { "color": "#000000", "width": 1 }.');
        else {
          unknown(o.outline, ['color', 'width'], `${where}, outline`);
          part.outline = {
            color: colour(o.outline, 'color', `${where}, outline`, true) ?? '#000000',
            width: length(o.outline, 'width', 0, 20, `${where}, outline`),
          };
        }
      }
      if (o.block !== undefined) {
        if (!isObject(o.block)) bad(where, '"block" should look like { "color": "#000000", "x": 1, "y": 2 }.');
        else {
          const at = `${where}, block`,
            b = o.block;
          unknown(b, ['color', 'x', 'y', 'edge'], at);
          part.block = { color: colour(b, 'color', at, true) ?? '#000000', x: length(b, 'x', -30, 30, at), y: length(b, 'y', -30, 30, at) };
          if (isObject(b.edge)) part.block.edge = { color: colour(b.edge, 'color', at, true) ?? '#000000', width: length(b.edge, 'width', 0, 20, at) };
          else if (b.edge !== undefined) bad(at, '"edge" should look like { "color": "#000000", "width": 1 }.');
        }
      }
      const p = corners(o.points, 'points', where),
        q = corners(o.inside, 'inside', where);
      if (p) part.points = p;
      if (q) part.inside = q;
      if (shape === 'path' && o.d !== undefined) {
        const list = typeof o.d === 'string' ? readPath(o.d) : null;
        if (!list) bad(where, '"d" should be a path made of M, L, C and Z with plain numbers, such as "M 10 10 L 90 10 L 50 80 Z".');
        else {
          points += list.reduce((s, r) => s + r.nodes.length, 0);
          part.d = o.d as string;
        }
      }
      parts.push(part);
    });
  if (points > TEMPLATE_LIMITS.points) bad('', `The paths hold ${points} points. ${TEMPLATE_LIMITS.points} is the most.`);

  const spots: TemplateBox[] = [];
  if (raw.spots !== undefined) {
    if (!Array.isArray(raw.spots) || raw.spots.length > TEMPLATE_LIMITS.spots) bad('', `"spots" should be a list of at most ${TEMPLATE_LIMITS.spots} boxes.`);
    else
      raw.spots.forEach((o: unknown, i) => {
        const where = `Spot ${i + 1}`;
        if (!isObject(o)) return bad(where, 'should look like { "x": 50, "y": 10, "width": 40, "height": 80 }.');
        unknown(o, PLACE, where);
        const b = {
          x: length(o, 'x', 0, 100, where),
          y: length(o, 'y', 0, 100, where),
          width: length(o, 'width', 2, 100, where),
          height: length(o, 'height', 2, 100, where),
        };
        if (b.x + b.width > 100.5 || b.y + b.height > 100.5) bad(where, 'runs past the edge of the page.');
        spots.push(b);
      });
  }
  const template: Template = {
    id,
    name: words(raw, 'name', '', TEMPLATE_LIMITS.name),
    about: words(raw, 'about', '', TEMPLATE_LIMITS.about),
    author: words(raw, 'author', '', 60),
    kind,
    palette: one(raw, 'colours', ['sun', 'night', 'grass', 'candy', 'sky', 'coal'], '', 'night'),
    clear: raw.clear === true,
    parts,
    spots,
  };
  return { template: problems.length ? null : template, problems };
}

/** The curves of a path written as M, L, C and Z, in the units it was written in; null when it is anything else. */
export function readPath(d: string): Path[] | null {
  if (d.length > TEMPLATE_LIMITS.bytes || !/^[\sMLCZ0-9.,-]*$/.test(d)) return null;
  const words = d.match(/[MLCZ]|-?(?:\d+\.?\d*|\.\d+)/g) ?? [],
    out: Path[] = [];
  let i = 0,
    cmd = '',
    now: Path | null = null;
  const num = (): number => Number(words[i++]),
    at = (x: number, y: number): PathNode => ({ x, y, w: 1, inX: 0, inY: 0, outX: 0, outY: 0, corner: true });
  while (i < words.length) {
    if (/[MLCZ]/.test(words[i]!)) cmd = words[i++]!;
    else if (cmd === 'M') cmd = 'L';
    else if (cmd === 'Z' || !cmd) return null;
    if (cmd === 'Z') {
      if (!now) return null;
      now.closed = true;
      const a = now.nodes[0]!,
        b = now.nodes[now.nodes.length - 1]!;
      // A path that comes back to its start before it closes has that point once.
      if (now.nodes.length > 2 && Math.hypot(a.x - b.x, a.y - b.y) < 0.02) {
        a.inX = b.inX;
        a.inY = b.inY;
        now.nodes.pop();
      }
      now = null;
      continue;
    }
    const need = cmd === 'C' ? 6 : 2,
      v = Array.from({ length: need }, num);
    if (v.some((n) => !Number.isFinite(n) || Math.abs(n) > 1000)) return null;
    if (cmd === 'M') out.push((now = { nodes: [at(v[0]!, v[1]!)], closed: false }));
    else {
      if (!now) return null;
      const last = now.nodes[now.nodes.length - 1]!,
        q = at(v[need - 2]!, v[need - 1]!);
      if (cmd === 'C') {
        last.outX = v[0]! - last.x;
        last.outY = v[1]! - last.y;
        q.inX = v[2]! - q.x;
        q.inY = v[3]! - q.y;
      }
      now.nodes.push(q);
    }
  }
  const good = out.filter((p) => p.nodes.length > 1);
  // Handles that carry on in one direction belong to a smooth point.
  for (const p of good)
    for (const n of p.nodes) {
      const a = Math.hypot(n.inX, n.inY),
        b = Math.hypot(n.outX, n.outY);
      if (a && b && (n.inX * n.outX + n.inY * n.outY) / (a * b) < -0.999) n.corner = false;
    }
  return good.length ? good : null;
}

/** Writes curves the way `readPath` reads them; `to` turns document pixels into the file's units. */
export function writePath(paths: Path[], to: (x: number, y: number) => [number, number]): string {
  const say = (x: number, y: number) =>
      to(x, y)
        .map((v) => String(Math.round(v * 100) / 100))
        .join(' '),
    out: string[] = [];
  for (const p of paths) {
    const n = p.nodes;
    if (n.length < 2) continue;
    out.push(`M ${say(n[0]!.x, n[0]!.y)}`);
    for (let i = 1; i < n.length + (p.closed ? 1 : 0); i++) {
      const a = n[i - 1]!,
        b = n[i % n.length]!,
        bent = a.outX || a.outY || b.inX || b.inY;
      if (bent) out.push(`C ${say(a.x + a.outX, a.y + a.outY)} ${say(b.x + b.inX, b.y + b.inY)} ${say(b.x, b.y)}`);
      else if (i < n.length) out.push(`L ${say(b.x, b.y)}`);
    }
    if (p.closed) out.push('Z');
  }
  return out.join(' ');
}
