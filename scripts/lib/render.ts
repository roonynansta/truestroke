import type { Point, Quad, Raster } from '@truestroke/core';
import type { Drawing } from './drawings';
import type { InkCoat } from './draw';
import { GRAPHITE, curve, fillShape, inkLine, onPaper, photograph, rng, tremble } from './draw';

export interface Rendered {
  image: Raster;
  /** Intended curves without tremor, in page pixels. */
  truth: { points: Point[]; closed: boolean; fill: boolean; gap: number }[];
  /** Page corners when the drawing was "photographed". */
  quad?: Quad;
  page: number;
}

/** Renders a drawing at `size` pixels. `photo` adds desk, perspective and lamp light. */
export function renderDrawing(
  d: Drawing,
  size: number,
  photo: 'flat' | 'uneven' | 'angled' = d.id.startsWith('09') ? 'uneven' : d.id.startsWith('10') ? 'angled' : 'flat',
  seed = 7,
): Rendered {
  const rand = rng(seed + d.id.charCodeAt(1) * 31);
  const k = size / 1000,
    u = size / 1500;
  const coats: InkCoat[] = [];
  const coat = (ink: InkCoat['ink']) => {
    const found = coats.find((c) => c.ink.join() === ink.join());
    if (found) return found.buf;
    coats.push({ ink, buf: new Float32Array(size * size) });
    return coats[coats.length - 1]!.buf;
  };
  const truth: Rendered['truth'] = [];
  const hand = { ...d.hand, tremor: d.hand.tremor * u, wave: d.hand.wave * u };
  for (const l of d.lines) {
    const buf = coat(l.ink ?? d.ink ?? GRAPHITE);
    const clean = curve(l, k);
    truth.push({ points: clean, closed: !!l.closed, fill: !!l.fill, gap: (l.gap ?? 0) * k });
    const shaky = tremble(clean, hand, rand, l.closed);
    if (l.closed) shaky.push(shaky[0]!);
    if (l.fill) fillShape(buf, size, size, shaky, d.dark);
    inkLine(buf, size, size, shaky, d.width * (l.width ?? 1) * u, l.profile ?? (() => 1), d.dark * (l.dark ?? 1), hand, rand, (l.gap ?? 0) * k);
  }
  const lamp = (x: number, y: number) => 1.02 - 0.55 * Math.min(1, Math.max(0, x * 0.75 + y * 0.5 - 0.25)) - (x + y * 0.6 > 1.05 ? 0.13 : 0);
  const look =
    d.paper === 'ink'
      ? { tint: [250, 249, 245] as [number, number, number], grain: 0.015, tooth: 0 }
      : { tint: [244, 238, 222] as [number, number, number], grain: 0.05, tooth: d.hand.grain };
  const page = onPaper(coats, size, size, { ...look, ...(photo === 'uneven' ? { light: lamp } : {}) }, rand);
  if (photo !== 'angled') return { image: page, truth, page: size };
  const W = Math.round(size * 1.2),
    H = Math.round(size * 1.15);
  const quad: Quad = [
    { x: 0.17 * W, y: 0.09 * H },
    { x: 0.87 * W, y: 0.06 * H },
    { x: 0.95 * W, y: 0.93 * H },
    { x: 0.06 * W, y: 0.88 * H },
  ];
  return { image: photograph(page, W, H, quad, rand, (x, y) => 1 - 0.32 * x * y - 0.1 * y), truth, quad, page: size };
}
