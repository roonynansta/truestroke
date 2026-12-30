import { createId } from '../math';
import type { Rect } from '../types';
import type { PageGuide, TrueStrokeDocument } from '../document/document';
import { vectorLayer } from '../document/document';
import type { FillStyle } from '../fill/style';
import { defaultLight, fillStyle } from '../fill/style';
import type { Path } from '../stroke/bezier';
import type { FontData, TextStyle } from '../text/layout';
import { textAt, textObject } from '../text/layout';
import { ellipsePath, rectPath } from '../vector/create';
import type { VectorObject } from '../vector/object';
import { averageWidth, createObject, objectBounds } from '../vector/object';
import type { Trim } from '../vector/trim';
import type { COLOUR_NAMES, Template, TemplateBox, TemplateKind, TemplatePart } from './format';
import { readPath, TEMPLATE_FORMAT, TEMPLATE_LIMITS, TEMPLATE_VERSION, writePath } from './format';
import { arrow, bolt, keep, polygon, rays, ribbon, rounded, shield, star } from './shapes';

/** Six sets of colours that keep words readable: `back` and `deep` for the page, `word` and `pop` for lettering, `ink` for edges. */
export const PALETTES = [
  { id: 'sun', name: 'Sunset', back: '#ff9a2e', deep: '#d6321f', word: '#ffffff', pop: '#ffe14d', low: '#a4560f', ink: '#24100a' },
  { id: 'night', name: 'Night', back: '#4353d6', deep: '#12143f', word: '#ffffff', pop: '#ffd23f', low: '#a4560f', ink: '#080a20' },
  { id: 'grass', name: 'Pitch', back: '#4fbf5a', deep: '#0f5130', word: '#ffffff', pop: '#ffe14d', low: '#a4560f', ink: '#06200f' },
  { id: 'candy', name: 'Candy', back: '#ff6fae', deep: '#7a2bd6', word: '#ffffff', pop: '#ffe14d', low: '#a4560f', ink: '#24084a' },
  { id: 'sky', name: 'Sky', back: '#6fd0f5', deep: '#1c56b8', word: '#ffffff', pop: '#ffd23f', low: '#a4560f', ink: '#07183a' },
  { id: 'coal', name: 'Coal', back: '#5a606d', deep: '#15171c', word: '#ffffff', pop: '#ff5a43', low: '#94201a', ink: '#050608' },
] as const;
export type Palette = (typeof PALETTES)[number];

/** Page sizes these are made for. */
export const PAGE_SIZES = [
  { id: 'youtube', name: 'YouTube thumbnail', kind: 'thumbnail', guide: 'thumbnail', width: 1280, height: 720 },
  { id: 'game', name: 'Game thumbnail', kind: 'thumbnail', guide: 'picture', width: 1920, height: 1080 },
  { id: 'icon', name: 'Game icon', kind: 'icon', guide: 'icon', width: 512, height: 512 },
  { id: 'logo', name: 'Logo', kind: 'logo', guide: 'logo', width: 1600, height: 900 },
] as const satisfies readonly { id: string; name: string; kind: TemplateKind; guide: PageGuide['kind']; width: number; height: number }[];
export type PageSize = (typeof PAGE_SIZES)[number];

/** Collects the parts of one page. Places come in hundredths of the page, so a layout fits every size. */
class Sheet {
  back: VectorObject[] = [];
  front: VectorObject[] = [];
  private readonly w: number;
  private readonly h: number;
  constructor(
    size: { width: number; height: number },
    private palette: Palette,
    private fonts: (id: string) => FontData,
  ) {
    this.w = size.width / 100;
    this.h = size.height / 100;
  }
  private colour = (c: string): string => (c.startsWith('#') ? c : this.palette[c as (typeof COLOUR_NAMES)[number]]);
  rect = (b: TemplateBox): Rect => ({ x: b.x * this.w, y: b.y * this.h, width: b.width * this.w, height: b.height * this.h });

  private paint(p: TemplatePart): { color: string; fill: FillStyle } {
    const { color: _own, ...base } = fillStyle(p.look ?? 'flat'),
      plain = !p.look || p.look === 'flat' ? { raise: 0, shine: 0 } : p.shape === 'page' ? { raise: 0 } : {},
      fill: FillStyle = { ...base, ...plain };
    for (const k of ['scale', 'angle', 'raise', 'shine'] as const) if (p[k] !== undefined) fill[k] = p[k];
    if (p.color2) fill.color2 = this.colour(p.color2);
    return { color: this.colour(p.color), fill };
  }
  private trim({ outline, block }: TemplatePart): { trim?: Trim } {
    if (!outline && !block) return {};
    const edge = (e: { color: string; width: number }) => ({ color: this.colour(e.color), width: e.width * this.h });
    return {
      trim: {
        ...(outline ? { outline: edge(outline) } : {}),
        ...(block
          ? { block: { color: this.colour(block.color), x: block.x * this.h, y: block.y * this.h, ...(block.edge ? { edge: edge(block.edge) } : {}) } }
          : {}),
      },
    };
  }
  private paths(p: TemplatePart): Path[] {
    const { w, h } = this,
      x = (p.x ?? 0) * w,
      y = (p.y ?? 0) * h,
      wide = (p.width ?? 0) * w,
      high = (p.height ?? 0) * h,
      size = (p.size ?? 0) * h,
      spin = ((p.turn ?? 0) * Math.PI) / 180,
      corners = (list: [number, number][]) => list.map(([a, b]) => [a * w, b * h] as const);
    switch (p.shape) {
      case 'page':
        // A little past the edge, so no light line can show there.
        return [rectPath({ x: -4, y: -4 }, { x: w * 100 + 4, y: h * 100 + 4 }, 1)];
      case 'box':
        return [p.round ? rounded(x, y, wide, high, Math.min(p.round * h, wide / 2, high / 2)) : rectPath({ x, y }, { x: x + wide, y: y + high }, 1)];
      case 'ellipse':
        return [ellipsePath(x + wide / 2, y + high / 2, wide / 2, high / 2, 1)];
      case 'circle':
        return [ellipsePath(x, y, size / 2, size / 2, 1)];
      case 'polygon':
        return [polygon(corners(p.points!))];
      case 'rays': {
        const all = rays({ x, y }, size || Math.hypot(w, h) * 100, p.count!, spin);
        return p.inside ? all.map((q) => clip(q, corners(p.inside!))).filter((q) => q.nodes.length > 2) : all;
      }
      case 'star':
        return [star({ x, y }, size / 2, p.count ?? 5, p.inner ?? 0.45, spin - Math.PI / 2)];
      case 'shield':
        return [shield(x, y, wide, high)];
      case 'ribbon':
        return [ribbon(x, y, wide, high).front];
      case 'ribbon-tails':
        return ribbon(x, y, wide, high).tails;
      case 'bolt':
        return [bolt(x, h * 100, wide)];
      case 'arrow':
        return [arrow(x, y, wide, high)];
      default: {
        const list = readPath(p.d ?? '') ?? [];
        return list.map((q) => ({
          ...q,
          nodes: q.nodes.map((n) => ({
            ...n,
            x: n.x * w,
            y: n.y * h,
            inX: n.inX * w,
            inY: n.inY * h,
            outX: n.outX * w,
            outY: n.outY * h,
            w: p.line ? p.line * h : 1,
          })),
        }));
      }
    }
  }
  add(p: TemplatePart): void {
    const { color, fill } = this.paint(p),
      more = p.opacity === undefined ? {} : { opacity: p.opacity };
    if (p.text !== undefined) {
      const b = this.rect({ x: p.x!, y: p.y!, width: p.width ?? 0, height: p.height ?? 0 }),
        style: Partial<TextStyle> = { value: p.text, font: p.font!, align: p.align ?? 'center' };
      for (const k of ['slant', 'curve', 'spacing', 'leading'] as const) if (p[k] !== undefined) style[k] = p[k];
      if (p.ring !== undefined) style.ring = p.ring * this.h;
      const o = textObject(
        textAt(b.x + (style.align === 'left' ? 0 : style.align === 'right' ? b.width : b.width / 2), b.y + b.height / 2, {
          ...style,
          ...(p.size ? { size: p.size * this.h } : { size: b.height / 2, fit: { width: b.width, height: b.height } }),
        }),
        this.fonts(p.font!),
        { color, fill, ...this.trim(p), ...more },
      );
      if (o) (p.front === false ? this.back : this.front).push(o);
      return;
    }
    const line = p.line !== undefined;
    // A coloured part cannot be dragged by accident; the bucket repaints it.
    (p.front ? this.front : this.back).push(
      createObject({
        kind: line ? 'stroke' : 'shape',
        ...(line ? {} : { origin: 'shape' as const, fill, ...this.trim(p) }),
        locked: true,
        paths: this.paths(p),
        color,
        ...more,
      }),
    );
  }
}

/** The part of a form that lies inside a convex outline. */
function clip(p: Path, outline: readonly (readonly [number, number])[]): Path {
  let area = 0;
  outline.forEach(([x, y], i) => {
    const [u, v] = outline[(i + 1) % outline.length]!;
    area += x * v - u * y;
  });
  const s = area < 0 ? -1 : 1;
  return outline.reduce((q, [x, y], i) => {
    const [u, v] = outline[(i + 1) % outline.length]!;
    return q.nodes.length > 2 ? keep(q, (px, py) => s * ((u - x) * (py - y) - (v - y) * (px - x))) : q;
  }, p);
}

export interface TemplateChoice {
  template: Template;
  size: PageSize;
  palette?: Palette;
  name?: string;
}
/** The lettering a template needs before it can be drawn. */
export const fontsOf = (t: Template): string[] => [...new Set(t.parts.flatMap((p) => (p.text === undefined ? [] : [p.font ?? 'anton'])))];
/** Whether a set of colours changes anything in it. */
export const followsPalette = (t: Template): boolean => /"color2?":"(?!#)/.test(JSON.stringify(t.parts));
export const paletteOf = (t: Template): Palette => PALETTES.find((p) => p.id === t.palette) ?? PALETTES[1];

/** A new document laid out from a template. Every part is an ordinary shape or text that can be changed. */
export function fromTemplate({ template: t, size, palette = paletteOf(t), name }: TemplateChoice, fonts: (id: string) => FontData): TrueStrokeDocument {
  const { width, height, guide } = size,
    s = new Sheet(size, palette, fonts);
  t.parts.forEach((p) => s.add(p));
  const spots = t.spots.map(s.rect),
    back = vectorLayer('Background', { role: 'colour', objects: s.back }),
    front = vectorLayer('Words', { objects: s.front });
  return {
    id: createId('p'),
    name: name ?? `${t.name}, ${size.name}`,
    width,
    height,
    background: t.kind === 'logo' || t.clear ? 'transparent' : palette.deep,
    layers: [back, front],
    activeLayer: front.id,
    scan: null,
    light: { ...defaultLight(width, height), strength: 0.45 },
    guide: { kind: guide, ...(spots.length ? { spots } : {}) },
  };
}

const slug = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '') || 'my-template';

/** The page kind a template for this document has: by its guide, or by its proportions. */
export const kindOf = (d: { width: number; height: number; guide?: PageGuide }): TemplateKind =>
  d.guide ? (d.guide.kind === 'icon' ? 'icon' : d.guide.kind === 'logo' ? 'logo' : 'thumbnail') : Math.abs(d.width / d.height - 1) < 0.1 ? 'icon' : 'thumbnail';

/**
 * Writes a page as a template file. Pictures and photos stay behind and are counted, so that nobody shares one by
 * accident.
 */
export function toTemplate(d: TrueStrokeDocument, about: { name: string; about: string; author: string }): { file: Record<string, unknown>; left: number } {
  const w = d.width / 100,
    h = d.height / 100,
    round = (v: number, k = 100) => Math.round(v * k) / k,
    to = (x: number, y: number): [number, number] => [x / w, y / h];
  let left = 0;
  const parts: Record<string, unknown>[] = [],
    layers = d.layers.filter((l) => l.type === 'vector' && l.visible && l.role !== 'extracted');
  left += d.layers.filter((l) => l.type !== 'vector' && l.visible).length;
  layers.forEach((l, at) => {
    if (l.type !== 'vector') return;
    const front = at > 0 && l.role !== 'colour' && l.role !== 'backdrop';
    for (const o of l.objects) {
      if (!o.visible) continue;
      if (o.picture) {
        left++;
        continue;
      }
      const paint: Record<string, unknown> = { color: o.color };
      if (o.fill) {
        const base = fillStyle(o.fill.material);
        if (o.fill.material !== 'flat') {
          paint.look = o.fill.material;
          paint.color2 = o.fill.color2;
        }
        const plain = o.fill.material === 'flat' ? { raise: 0, shine: 0 } : {};
        for (const k of ['scale', 'angle', 'raise', 'shine'] as const) if (o.fill[k] !== { ...base, ...plain }[k]) paint[k] = round(o.fill[k]);
      }
      if (o.opacity < 1) paint.opacity = round(Math.max(0.02, o.opacity));
      const edge = (e: { color: string; width: number }) => ({ color: e.color, width: round(e.width / h) });
      if (o.trim?.outline) paint.outline = edge(o.trim.outline);
      if (o.trim?.block)
        paint.block = {
          color: o.trim.block.color,
          x: round(o.trim.block.x / h),
          y: round(o.trim.block.y / h),
          ...(o.trim.block.edge ? { edge: edge(o.trim.block.edge) } : {}),
        };
      const t = o.text,
        upright = t && Math.abs(t.place[1]) < 1e-3 && Math.abs(t.place[2]) < 1e-3 && Math.abs(t.place[0] - t.place[3]) < 1e-3;
      if (t && upright) {
        // Words stay words, so whoever uses the template can type their own.
        const k = t.place[0],
          b = objectBounds(o)!,
          fit = t.fit && { width: t.fit.width * k, height: t.fit.height * k },
          size = fit ?? { width: b.width, height: b.height },
          x = t.ring !== undefined ? t.place[4] : fit ? t.place[4] - (t.align === 'left' ? 0 : t.align === 'right' ? size.width : size.width / 2) : b.x,
          y = t.ring !== undefined ? t.place[5] : fit ? t.place[5] - size.height / 2 : b.y;
        parts.push({
          text: t.value.slice(0, TEMPLATE_LIMITS.text),
          font: t.font,
          x: round(x / w),
          y: round(y / h),
          ...(t.ring !== undefined
            ? { ring: round((t.ring * k) / h), size: round((t.size * k) / h) }
            : { width: round(size.width / w), height: round(size.height / h) }),
          ...(t.align !== 'center' ? { align: t.align } : {}),
          ...(t.slant ? { slant: round(t.slant) } : {}),
          ...(t.curve ? { curve: round(t.curve) } : {}),
          ...(t.spacing ? { spacing: round(t.spacing) } : {}),
          ...(t.leading !== 1.25 ? { leading: round(t.leading) } : {}),
          ...paint,
          ...(front ? {} : { front: false }),
        });
        continue;
      }
      const b = objectBounds(o);
      if (!b || !o.paths.length) continue;
      if (
        o.kind !== 'stroke' &&
        b.x <= 0 &&
        b.y <= 0 &&
        b.x + b.width >= d.width &&
        b.y + b.height >= d.height &&
        o.paths.length === 1 &&
        o.paths[0]!.nodes.length === 4
      ) {
        parts.push({ shape: 'page', ...paint });
        continue;
      }
      parts.push({
        shape: 'path',
        d: writePath(o.paths, to),
        ...(o.kind === 'stroke' && !o.fill ? { line: Math.max(0.05, round(averageWidth(o) / h)) } : {}),
        ...paint,
        ...(front ? { front: true } : {}),
      });
    }
  });
  const kind = kindOf(d);
  return {
    left,
    file: {
      format: TEMPLATE_FORMAT,
      version: TEMPLATE_VERSION,
      id: slug(about.name),
      name: about.name,
      about: about.about,
      author: about.author,
      kind,
      ...(d.background === 'transparent' && kind !== 'logo' ? { clear: true } : {}),
      parts,
      spots: (d.guide?.spots ?? []).map((s) => {
        const x = Math.max(0, s.x / w),
          y = Math.max(0, s.y / h);
        return { x: round(x), y: round(y), width: round(Math.min(100 - x, s.width / w)), height: round(Math.min(100 - y, s.height / h)) };
      }),
    },
  };
}

/** Writes a template file with one part to a line, which is how the files in the project look. */
export function printTemplate(file: Record<string, unknown>): string {
  const line = (v: unknown): string =>
      Array.isArray(v)
        ? `[${v.map(line).join(', ')}]`
        : typeof v === 'object' && v
          ? `{ ${Object.entries(v)
              .map(([k, q]) => `${JSON.stringify(k)}: ${line(q)}`)
              .join(', ')} }`
          : JSON.stringify(v),
    rows = Object.entries(file).map(([k, v]) =>
      Array.isArray(v) && v.length ? `  ${JSON.stringify(k)}: [\n${v.map((p) => `    ${line(p)}`).join(',\n')}\n  ]` : `  ${JSON.stringify(k)}: ${line(v)}`,
    );
  return `{\n${rows.join(',\n')}\n}\n`;
}
