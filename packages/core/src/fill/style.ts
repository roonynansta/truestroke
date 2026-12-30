import type { Point, Rect } from '../types';

/**
 * What an area can be made of. Every one is drawn by code; none is a picture.
 *
 * The first four are the looks of drawn game logos: a fade, light on the upper edges, shade under the lower ones.
 * They follow the shape of the area itself. The rest are patterns laid over it.
 */
export const MATERIALS = [
  { id: 'glossy', name: 'Glossy', colors: ['#ffd83a', '#f47a14'], two: true, raise: 0.6, shine: 0.9, logo: true },
  { id: 'carved', name: 'Carved', colors: ['#fdf0cf', '#c79f68'], two: true, raise: 0.7, shine: 0.3, logo: true },
  { id: 'metal', name: 'Metal', colors: ['#ffe07a', '#c8740e'], two: true, raise: 0.6, shine: 0.8, logo: true },
  { id: 'sunk', name: 'Sunk in', colors: ['#4fc3ff', '#1d55c9'], two: true, raise: 0.5, shine: 0, logo: true },
  { id: 'flat', name: 'Flat', colors: ['#d9902f', '#8a4b12'], two: false, raise: 0.12, shine: 0 },
  { id: 'gradient', name: 'Fade', colors: ['#ffb03a', '#d6321f'], two: true },
  { id: 'glow', name: 'Round fade', colors: ['#fff0a8', '#e07a1c'], two: true },
  { id: 'gold', name: 'Shiny metal', colors: ['#f6c544', '#7a4a10'], two: true, shine: 0.8, raise: 0.5 },
  { id: 'steel', name: 'Brushed metal', colors: ['#c3cad2', '#6f7a86'], two: true, shine: 0.55, raise: 0.35 },
  { id: 'wood', name: 'Wood', colors: ['#c08a4e', '#7b4a23'], two: true },
  { id: 'stone', name: 'Stone', colors: ['#a3a7a6', '#5c6264'], two: true, raise: 0.4 },
  { id: 'brick', name: 'Brick', colors: ['#b5523a', '#e0d3c0'], two: true },
  { id: 'grass', name: 'Grass', colors: ['#5fae3a', '#2c6e26'], two: true },
  { id: 'pitch', name: 'Football pitch', colors: ['#57ad43', '#3f8f36'], two: true },
  { id: 'fabric', name: 'Cloth', colors: ['#3f6fb5', '#274a80'], two: true },
  { id: 'leather', name: 'Leather', colors: ['#8c4a2b', '#4f2615'], two: true, shine: 0.3 },
  { id: 'scales', name: 'Scales', colors: ['#2fa08a', '#11564f'], two: true, shine: 0.4 },
  { id: 'dots', name: 'Comic dots', colors: ['#ffd23f', '#ef4b3f'], two: true },
  { id: 'stripes', name: 'Stripes', colors: ['#ef4b3f', '#fff4e0'], two: true },
  { id: 'checks', name: 'Checks', colors: ['#f4f1ea', '#23262b'], two: true },
  { id: 'camo', name: 'Camo', colors: ['#7d8a4e', '#3c4a2a'], two: true },
  { id: 'crayon', name: 'Crayon', colors: ['#e2574c', '#fff6ea'], two: true },
  { id: 'watercolour', name: 'Water paint', colors: ['#5aa7d6', '#e8f4fb'], two: true },
  { id: 'ice', name: 'Ice', colors: ['#bfe6f7', '#5fa9d6'], two: true, shine: 0.7, raise: 0.4 },
  { id: 'lava', name: 'Lava', colors: ['#3a1a16', '#ff7a1a'], two: true },
  { id: 'space', name: 'Night sky', colors: ['#1b1f4a', '#8a4fc4'], two: true },
] as const satisfies readonly { id: string; name: string; colors: readonly [string, string]; two: boolean; shine?: number; raise?: number; logo?: boolean }[];
export type Material = (typeof MATERIALS)[number]['id'];

export interface FillStyle {
  material: Material;
  /** The second colour; the first is the object's own. */
  color2: string;
  /** Size of the pattern, 1 is normal. */
  scale: number;
  /** Turn of the pattern in degrees. */
  angle: number;
  /** How far the area swells towards the viewer, 0..1. */
  raise: number;
  /** How bright the light's reflection is, 0..1. */
  shine: number;
  /** The box the fade runs across, when it is not the area's own: the hole of a letter shows the ribbon behind it. */
  over?: Rect;
}
export const isLogoLook = (m: Material): boolean => LOGO.has(m);
const LOGO = new Set<Material>(MATERIALS.flatMap((m) => ('logo' in m ? [m.id] : [])));
export function fillStyle(material: Material): FillStyle & { color: string } {
  const m = MATERIALS.find((q) => q.id === material) ?? MATERIALS[0];
  return {
    material: m.id,
    color: m.colors[0],
    color2: m.colors[1],
    scale: 1,
    angle: 0,
    raise: 'raise' in m ? m.raise : 0.2,
    shine: 'shine' in m ? m.shine : 0.1,
  };
}

/** One lamp for the whole drawing. */
export interface LightState extends Point {
  on: boolean;
  /** How strongly it shades, 0..1. */
  strength: number;
  /** Soft shading, or a comic artist's hard-edged steps. */
  look: 'soft' | 'comic';
}
export const defaultLight = (width: number, height: number): LightState => ({ on: true, x: width * 0.22, y: height * 0.12, strength: 0.6, look: 'soft' });
