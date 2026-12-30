import { createId } from '../math';
import type { Rect } from '../types';
import type { PageGuide, TrueStrokeDocument } from '../document/document';
import { vectorLayer } from '../document/document';
import type { FillStyle, Material } from '../fill/style';
import { defaultLight, fillStyle } from '../fill/style';
import type { Path } from '../stroke/bezier';
import type { FontData, TextStyle } from '../text/layout';
import { textAt, textObject } from '../text/layout';
import { ellipsePath, rectPath } from '../vector/create';
import type { VectorObject } from '../vector/object';
import { createObject } from '../vector/object';
import type { Trim } from '../vector/trim';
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

export type TemplateKind = 'thumbnail' | 'icon' | 'logo';
export interface TemplateInfo {
  id: string;
  name: string;
  about: string;
  kind: TemplateKind;
  fonts: readonly string[];
  palette: Palette['id'];
}

export const TEMPLATES = [
  {
    id: 'shout',
    name: 'Big words',
    about: 'Two or three words on the left, your character on the right',
    kind: 'thumbnail',
    fonts: ['luckiest-guy'],
    palette: 'sun',
  },
  { id: 'number', name: 'Big number', about: 'One huge number and a strip that says what it is', kind: 'thumbnail', fonts: ['anton'], palette: 'night' },
  { id: 'versus', name: 'Versus', about: 'Two sides and a flash of lightning between them', kind: 'thumbnail', fonts: ['bangers'], palette: 'sky' },
  { id: 'match', name: 'Match day', about: 'A pitch under floodlights with a score', kind: 'thumbnail', fonts: ['anton', 'black-ops-one'], palette: 'grass' },
  {
    id: 'change',
    name: 'Before and after',
    about: 'A sketch on one side, what it became on the other',
    kind: 'thumbnail',
    fonts: ['bungee'],
    palette: 'candy',
  },
  { id: 'plain', name: 'One idea', about: 'One word and lots of room for your drawing', kind: 'thumbnail', fonts: ['fredoka'], palette: 'coal' },
  { id: 'icon-burst', name: 'Burst', about: 'Your character in front of rays, one word below', kind: 'icon', fonts: ['luckiest-guy'], palette: 'sky' },
  { id: 'icon-badge', name: 'Round badge', about: 'A ring with the name along the top', kind: 'icon', fonts: ['bungee'], palette: 'night' },
  { id: 'icon-shield', name: 'Shield', about: 'A metal shield with your drawing on it', kind: 'icon', fonts: ['black-ops-one'], palette: 'grass' },
  { id: 'logo-arch', name: 'Arched name', about: 'A name in an arch over a second line', kind: 'logo', fonts: ['luckiest-guy', 'bungee'], palette: 'sun' },
  { id: 'logo-shield', name: 'Club badge', about: 'A shield with a banner for the name', kind: 'logo', fonts: ['black-ops-one'], palette: 'night' },
  { id: 'logo-stack', name: 'Block letters', about: 'Two leaning lines that stand up from the page', kind: 'logo', fonts: ['anton'], palette: 'coal' },
  { id: 'logo-pixel', name: 'Pixel name', about: 'Square letters, as in an old arcade game', kind: 'logo', fonts: ['pixelify-sans'], palette: 'candy' },
] as const satisfies readonly TemplateInfo[];
export type TemplateId = (typeof TEMPLATES)[number]['id'];

/** Page sizes these are made for. */
export const PAGE_SIZES = [
  { id: 'youtube', name: 'YouTube thumbnail', kind: 'thumbnail', guide: 'thumbnail', width: 1280, height: 720 },
  { id: 'game', name: 'Game thumbnail', kind: 'thumbnail', guide: 'picture', width: 1920, height: 1080 },
  { id: 'icon', name: 'Game icon', kind: 'icon', guide: 'icon', width: 512, height: 512 },
  { id: 'logo', name: 'Logo', kind: 'logo', guide: 'logo', width: 1600, height: 900 },
] as const satisfies readonly { id: string; name: string; kind: TemplateKind; guide: PageGuide['kind']; width: number; height: number }[];
export type PageSize = (typeof PAGE_SIZES)[number];

type Paint = Partial<FillStyle> & { material?: Material; color: string };
interface Words extends Partial<Omit<TextStyle, 'place' | 'fit'>> {
  value: string;
  font: string;
}

/** Collects the parts of one page. Everything is measured in parts of the page, so a layout fits every size. */
class Sheet {
  back: VectorObject[] = [];
  front: VectorObject[] = [];
  constructor(
    readonly w: number,
    readonly h: number,
    private fonts: (id: string) => FontData,
  ) {}
  /** A coloured part. It cannot be dragged by accident; the bucket repaints it. */
  part(where: 'back' | 'front', paths: Path[], { color, ...style }: Paint, trim?: Trim): void {
    const { color: _first, ...base } = fillStyle(style.material ?? 'flat');
    this[where].push(
      createObject({
        kind: 'shape',
        origin: 'shape',
        locked: true,
        paths,
        color,
        fill: { ...base, ...(style.material && style.material !== 'flat' ? {} : { raise: 0, shine: 0 }), ...style },
        ...(trim ? { trim } : {}),
      }),
    );
  }
  page(paint: Paint): void {
    // A little past the edge, so no light line can show there.
    this.part('back', [rectPath({ x: -4, y: -4 }, { x: this.w + 4, y: this.h + 4 }, 1)], { raise: 0, shine: 0, ...paint });
  }
  /** Words that fill a box, or that have a size of their own. */
  words(t: Words, b: Rect, { color, ...style }: Paint, trim?: Trim): void {
    const { color: _first, ...base } = fillStyle(style.material ?? 'flat'),
      o = textObject(
        textAt(b.x + (t.align === 'left' ? 0 : t.align === 'right' ? b.width : b.width / 2), b.y + b.height / 2, {
          ...t,
          ...(t.size ? {} : { size: b.height / 2, fit: { width: b.width, height: b.height } }),
        }),
        this.fonts(t.font),
        { color, fill: { ...base, ...(style.material && style.material !== 'flat' ? {} : { raise: 0, shine: 0 }), ...style }, ...(trim ? { trim } : {}) },
      );
    if (o) this.front.push(o);
  }
}

type Layout = (s: Sheet, p: Palette) => Rect[];
const box = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
/** A thick dark edge and a block below: the pair that keeps words readable on any background. */
const standing = (ink: string, size: number, deep = 1): Trim => ({
  outline: { color: ink, width: size * 0.075 },
  block: { color: ink, x: size * 0.05 * deep, y: size * 0.09 * deep },
});

const LAYOUTS: Record<TemplateId, Layout> = {
  shout(s, p) {
    const { w, h } = s,
      c = { x: w * 0.72, y: h * 0.52 };
    s.page({ material: 'glow', color: p.back, color2: p.deep, scale: 1 });
    s.part('back', rays(c, w, 14, 0.1), { color: '#ffffff' });
    s.back[s.back.length - 1]!.opacity = 0.18;
    s.words({ value: 'WAIT,', font: 'luckiest-guy', align: 'left' }, box(w * 0.05, h * 0.13, w * 0.5, h * 0.27), { color: p.word }, standing(p.ink, h * 0.27));
    s.words({ value: 'WHAT?!', font: 'luckiest-guy', align: 'left' }, box(w * 0.05, h * 0.47, w * 0.54, h * 0.32), { color: p.pop }, standing(p.ink, h * 0.3));
    return [box(w * 0.56, h * 0.08, w * 0.4, h * 0.92)];
  },
  number(s, p) {
    const { w, h } = s;
    s.page({ material: 'gradient', color: p.back, color2: p.deep });
    s.part('back', rays({ x: w * 0.3, y: h * 0.42 }, w * 1.2, 20), { color: '#ffffff' });
    s.back[s.back.length - 1]!.opacity = 0.1;
    s.words(
      { value: '1,000', font: 'anton', slant: 6 },
      box(w * 0.05, h * 0.1, w * 0.56, h * 0.46),
      { material: 'gold', color: p.pop, color2: p.low, raise: 0.35, shine: 0.5 },
      standing(p.ink, h * 0.42, 0.8),
    );
    s.part('front', [polygon([[w * 0.045, h * 0.665], [w * 0.62, h * 0.63], [w * 0.61, h * 0.835], [w * 0.035, h * 0.87]])], { color: p.id === 'coal' ? '#ff5a43' : '#e8342c' }, { outline: { color: p.ink, width: h * 0.012 } }); // prettier-ignore
    s.words({ value: 'IN 24 HOURS', font: 'anton', slant: 6 }, box(w * 0.085, h * 0.685, w * 0.485, h * 0.13), { color: '#ffffff' });
    return [box(w * 0.62, h * 0.06, w * 0.35, h * 0.94)];
  },
  versus(s, p) {
    const { w, h } = s;
    s.page({ material: 'gradient', color: p.back, color2: p.deep, angle: 0 });
    s.part('back', [polygon([[w * 0.57, -4], [w + 4, -4], [w + 4, h + 4], [w * 0.43, h + 4]])], { material: 'gradient', color: '#ff8a3c', color2: '#c3221f', raise: 0 }); // prettier-ignore
    // Each side's rays end where the other side begins.
    for (const side of [1, -1]) {
      const cut = (y: number) => w * (0.57 - (0.14 * (y + 4)) / (h + 8)),
        list = rays({ x: w * (side > 0 ? 0.22 : 0.78), y: h * 0.55 }, w, 16, 0.08).map((q) => keep(q, (x, y) => (cut(y) - x) * side));
      s.part(
        'back',
        list.filter((q) => q.nodes.length > 2),
        { color: '#ffffff' },
      );
      s.back[s.back.length - 1]!.opacity = 0.16;
    }
    s.part('front', [bolt(w * 0.5, h, w * 0.05)], { color: p.pop }, { outline: { color: p.ink, width: h * 0.014 } });
    s.words({ value: 'VS', font: 'bangers' }, box(w * 0.39, h * 0.3, w * 0.22, h * 0.34), { color: '#ffffff' }, standing(p.ink, h * 0.32));
    s.words({ value: 'THEM', font: 'bangers' }, box(w * 0.07, h * 0.76, w * 0.28, h * 0.15), { color: p.word }, standing(p.ink, h * 0.15));
    s.words({ value: 'YOU', font: 'bangers' }, box(w * 0.6, h * 0.76, w * 0.22, h * 0.15), { color: p.word }, standing(p.ink, h * 0.15));
    return [box(w * 0.05, h * 0.06, w * 0.33, h * 0.68), box(w * 0.63, h * 0.06, w * 0.33, h * 0.68)];
  },
  match(s, p) {
    const { w, h } = s;
    s.page({ material: 'gradient', color: '#0b1430', color2: '#2d4a8a', raise: 0 });
    s.part('back', [polygon([[w * 0.1, -4], [w * 0.16, -4], [w * 0.62, h * 0.62], [w * 0.2, h * 0.62]])], { color: '#ffffff' }); // prettier-ignore
    s.back[s.back.length - 1]!.opacity = 0.12;
    s.part('back', [polygon([[w * 0.84, -4], [w * 0.9, -4], [w * 0.8, h * 0.62], [w * 0.38, h * 0.62]])], { color: '#ffffff' }); // prettier-ignore
    s.back[s.back.length - 1]!.opacity = 0.12;
    s.part('back', [rectPath({ x: -4, y: h * 0.6 }, { x: w + 4, y: h + 4 }, 1)], {
      material: 'pitch',
      color: p.back,
      color2: p.deep,
      scale: 2,
      raise: 0,
      angle: 90,
    });
    s.part('back', [rectPath({ x: -4, y: h * 0.6 }, { x: w + 4, y: h * 0.612 }, 1)], { color: '#ffffff' });
    for (const x of [0.13, 0.87])
      s.part('back', [ellipsePath(w * x, h * 0.02, w * 0.045, w * 0.03, 1)], { material: 'glow', color: '#ffffff', color2: '#ffe9a8', raise: 0 });
    s.words({ value: 'LAST MINUTE!', font: 'anton', slant: 8 }, box(w * 0.05, h * 0.1, w * 0.58, h * 0.24), { color: p.pop }, standing(p.ink, h * 0.2));
    s.part('front', [rounded(w * 0.06, h * 0.68, w * 0.32, h * 0.22, h * 0.035)], { color: '#101418' }, { outline: { color: '#ffffff', width: h * 0.01 } });
    s.words({ value: '3 - 2', font: 'black-ops-one' }, box(w * 0.095, h * 0.715, w * 0.25, h * 0.15), { color: '#ffffff' });
    return [box(w * 0.6, h * 0.14, w * 0.36, h * 0.84)];
  },
  change(s, p) {
    const { w, h } = s;
    s.page({ material: 'gradient', color: p.back, color2: p.deep, raise: 0 });
    s.part('back', [polygon([[-4, -4], [w * 0.47, -4], [w * 0.47, h + 4], [-4, h + 4]])], { material: 'crayon', color: '#fbf7ec', color2: '#efe7d2', raise: 0 }); // prettier-ignore
    s.part('front', [arrow(w * 0.4, h * 0.36, w * 0.16, h * 0.26)], { color: p.pop }, { outline: { color: p.ink, width: h * 0.018 } });
    s.words(
      { value: 'BEFORE', font: 'bungee' },
      box(w * 0.05, h * 0.06, w * 0.34, h * 0.13),
      { color: '#e8342c' },
      { outline: { color: '#ffffff', width: h * 0.014 } },
    );
    s.words({ value: 'AFTER', font: 'bungee' }, box(w * 0.6, h * 0.06, w * 0.32, h * 0.13), { color: p.word }, standing(p.ink, h * 0.13));
    return [box(w * 0.04, h * 0.24, w * 0.35, h * 0.7), box(w * 0.58, h * 0.24, w * 0.37, h * 0.62)];
  },
  plain(s, p) {
    const { w, h } = s;
    s.page({ material: 'glow', color: p.back, color2: p.deep, raise: 0 });
    s.words({ value: 'Why?', font: 'fredoka', align: 'left' }, box(w * 0.06, h * 0.3, w * 0.38, h * 0.36), { color: p.word });
    return [box(w * 0.46, h * 0.06, w * 0.5, h * 0.94)];
  },
  'icon-burst'(s, p) {
    const { w, h } = s;
    s.page({ material: 'glow', color: p.back, color2: p.deep, raise: 0 });
    s.part('back', rays({ x: w / 2, y: h * 0.45 }, w, 12, 0.13), { color: '#ffffff' });
    s.back[s.back.length - 1]!.opacity = 0.24;
    s.words({ value: 'RUN!', font: 'luckiest-guy' }, box(w * 0.09, h * 0.66, w * 0.82, h * 0.25), { color: p.pop }, standing(p.ink, h * 0.24));
    return [box(w * 0.14, h * 0.06, w * 0.72, h * 0.66)];
  },
  'icon-badge'(s, p) {
    const { w, h } = s,
      m = w / 2;
    s.page({ material: 'gradient', color: p.back, color2: p.deep, raise: 0 });
    s.part(
      'back',
      [ellipsePath(m, h * 0.52, w * 0.44, w * 0.44, 1)],
      { material: 'gold', color: p.pop, color2: p.low, raise: 0.5, shine: 0.7 },
      { outline: { color: p.ink, width: w * 0.012 } },
    );
    s.part('back', [ellipsePath(m, h * 0.52, w * 0.4, w * 0.4, 1)], { color: p.deep });
    s.part(
      'back',
      [ellipsePath(m, h * 0.52, w * 0.29, w * 0.29, 1)],
      { material: 'glow', color: p.back, color2: p.deep, raise: 0 },
      { outline: { color: p.pop, width: w * 0.008 } },
    );
    s.words({ value: 'GAME NAME', font: 'bungee', size: w * 0.066, spacing: 4, ring: w * 0.313 }, box(m, h * 0.52, 0, 0), { color: p.word });
    for (const a of [0.24, 0.5, 0.76]) {
      const q = Math.PI * a;
      s.part('back', [star({ x: m + Math.cos(q) * w * 0.345, y: h * 0.52 + Math.sin(q) * w * 0.345 }, w * 0.036)], { color: p.pop });
    }
    return [box(w * 0.28, h * 0.3, w * 0.44, h * 0.44)];
  },
  'icon-shield'(s, p) {
    const { w, h } = s;
    s.page({ material: 'pitch', color: p.back, color2: p.deep, scale: 1.6, raise: 0 });
    s.part(
      'back',
      [shield(w * 0.1, h * 0.05, w * 0.8, h * 0.9)],
      { material: 'gold', color: '#e6ebf0', color2: '#66717d', raise: 0.6, shine: 0.7 },
      { outline: { color: p.ink, width: w * 0.014 } },
    );
    s.part(
      'back',
      [shield(w * 0.155, h * 0.11, w * 0.69, h * 0.775)],
      { material: 'gradient', color: p.back, color2: p.deep, raise: 0 },
      { outline: { color: p.ink, width: w * 0.007 } },
    );
    s.words({ value: 'FC', font: 'black-ops-one' }, box(w * 0.34, h * 0.62, w * 0.32, h * 0.16), { color: p.pop }, standing(p.ink, h * 0.14));
    return [box(w * 0.23, h * 0.16, w * 0.54, h * 0.45)];
  },
  'logo-arch'(s, p) {
    const { w, h } = s;
    s.words(
      { value: 'SUPER', font: 'luckiest-guy', curve: 32 },
      box(w * 0.16, h * 0.06, w * 0.68, h * 0.44),
      { material: 'gradient', color: p.pop, color2: p.back, raise: 0.25, shine: 0.25 },
      standing(p.ink, h * 0.32),
    );
    s.words({ value: 'STAR GAME', font: 'bungee' }, box(w * 0.2, h * 0.56, w * 0.6, h * 0.17), { color: '#ffffff' }, standing(p.deep, h * 0.17));
    return [box(w * 0.4, h * 0.76, w * 0.2, h * 0.22)];
  },
  'logo-shield'(s, p) {
    const { w, h } = s,
      top = h * 0.03,
      tall = h * 0.92,
      wide = tall * 0.86,
      x = (w - wide) / 2,
      r = ribbon(w * 0.2, h * 0.57, w * 0.6, h * 0.17);
    s.part(
      'back',
      [shield(x, top, wide, tall)],
      { material: 'gold', color: p.pop, color2: p.low, raise: 0.6, shine: 0.7 },
      { outline: { color: p.ink, width: h * 0.014 } },
    );
    s.part(
      'back',
      [shield(x + wide * 0.06, top + tall * 0.06, wide * 0.88, tall * 0.88)],
      { material: 'gradient', color: p.back, color2: p.deep, raise: 0 },
      { outline: { color: p.ink, width: h * 0.006 } },
    );
    s.part('front', r.tails, { color: '#a3201b' }, { outline: { color: p.ink, width: h * 0.012 } });
    s.part('front', [r.front], { material: 'gradient', color: '#ef4b3f', color2: '#c9271f', raise: 0.15 }, { outline: { color: p.ink, width: h * 0.012 } });
    s.words({ value: 'YOUR GAME', font: 'black-ops-one' }, box(w * 0.23, h * 0.605, w * 0.54, h * 0.1), { color: '#ffffff' });
    return [box(w * 0.37, h * 0.13, w * 0.26, h * 0.41)];
  },
  'logo-stack'(s, p) {
    const { w, h } = s,
      deep: Trim = { outline: { color: p.ink, width: h * 0.016 }, block: { color: p.ink, x: h * 0.045, y: h * 0.06 } };
    s.words(
      { value: 'STREET', font: 'anton', slant: 10 },
      box(w * 0.16, h * 0.08, w * 0.62, h * 0.36),
      { material: 'steel', color: '#f2f4f7', color2: '#9aa5b1', raise: 0.3, shine: 0.5 },
      deep,
    );
    s.words({ value: 'KINGS', font: 'anton', slant: 10 }, box(w * 0.2, h * 0.5, w * 0.62, h * 0.4), { color: p.pop, raise: 0.2, shine: 0.2 }, deep);
    return [box(w * 0.76, h * 0.06, w * 0.2, h * 0.4)];
  },
  'logo-pixel'(s, p) {
    const { w, h } = s;
    s.words(
      { value: 'BLOCK', font: 'pixelify-sans' },
      box(w * 0.14, h * 0.1, w * 0.72, h * 0.36),
      { color: p.pop },
      { outline: { color: p.ink, width: h * 0.02 }, block: { color: p.deep, x: 0, y: h * 0.055 } },
    );
    s.words(
      { value: 'RUNNER', font: 'pixelify-sans' },
      box(w * 0.14, h * 0.55, w * 0.72, h * 0.33),
      { color: p.back },
      { outline: { color: p.ink, width: h * 0.02 }, block: { color: p.deep, x: 0, y: h * 0.055 } },
    );
    return [];
  },
};

export interface TemplateChoice {
  id: TemplateId;
  size: PageSize;
  palette?: Palette;
  name?: string;
}

/** A new document laid out from a template. Every part is an ordinary shape or text that can be changed. */
export function fromTemplate(choice: TemplateChoice, fonts: (id: string) => FontData): TrueStrokeDocument {
  const info: TemplateInfo = TEMPLATES.find((t) => t.id === choice.id)!,
    { width, height, guide } = choice.size,
    palette = choice.palette ?? PALETTES.find((p) => p.id === info.palette)!,
    s = new Sheet(width, height, fonts),
    spots = LAYOUTS[choice.id](s, palette),
    back = vectorLayer('Background', { role: 'colour', objects: s.back }),
    front = vectorLayer('Words', { objects: s.front });
  return {
    id: createId('p'),
    name: choice.name ?? `${info.name}, ${choice.size.name}`,
    width,
    height,
    background: info.kind === 'logo' ? 'transparent' : palette.deep,
    layers: [back, front],
    activeLayer: front.id,
    scan: null,
    light: { ...defaultLight(width, height), strength: 0.45 },
    guide: { kind: guide, ...(spots.length ? { spots } : {}) },
  };
}
