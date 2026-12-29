/** Everyday pens, as they look on white paper at full strength. */
import type { Drawing } from './drawings';
import { DRAWINGS } from './drawings';

export const PENS: Record<string, [number, number, number]> = {
  black: [35, 35, 40],
  pencil: [70, 70, 76],
  red: [214, 48, 58],
  blue: [44, 66, 168],
  'sky blue': [70, 160, 225],
  green: [34, 145, 84],
  orange: [242, 132, 40],
  pink: [240, 96, 160],
  purple: [120, 62, 165],
  brown: [134, 84, 52],
  yellow: [246, 206, 48],
};
/** How much of the pen's strength reaches the paper. */
export const PRESSURE = { firm: 0.92, light: 0.45, faint: 0.22 };

/** The cat, drawn with one pen. */
export function penDrawing(pen: string, press: keyof typeof PRESSURE, id = '09'): Drawing {
  const d = DRAWINGS.find((q) => q.id.startsWith(id))!;
  const grain = pen === 'pencil' ? 0.6 : press === 'firm' ? 0.1 : 0.35;
  return {
    ...d,
    id: `pen-${pen}-${press}`,
    ink: PENS[pen]!,
    dark: PRESSURE[press],
    hand: { ...d.hand, grain },
    paper: pen === 'pencil' ? 'pencil' : 'ink',
    width: 4.5,
  };
}
