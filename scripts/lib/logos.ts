import type { SKRSContext2D } from '@napi-rs/canvas';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Raster } from '@truestroke/core';
import { penDrawing } from './pens';
import type { PhoneLook } from './phone';
import { phonePhoto } from './phone';
import { renderDrawing } from './render';
import type { Rendered } from './render';

/** Invented emblems: slanted letters with sharp corners, a tapering swoosh, a ring and a small dot. */
export function emblem(size: number, ground: string | null, inks: { main: string; second?: string; edge?: string }): Raster {
  const c = createCanvas(size, size),
    g: SKRSContext2D = c.getContext('2d'),
    k = size / 1000;
  if (ground) {
    g.fillStyle = ground;
    g.fillRect(0, 0, size, size);
  }
  g.scale(k, k);
  const shape = (color: string, draw: () => void, edge = inks.edge) => {
    g.beginPath();
    draw();
    if (edge) {
      g.strokeStyle = edge;
      g.lineWidth = 26;
      g.lineJoin = 'miter';
      g.miterLimit = 3;
      g.stroke();
    }
    g.fillStyle = color;
    g.fill('evenodd');
  };
  const poly = (...p: number[]) => {
    for (let i = 0; i < p.length; i += 2)
      if (i) g.lineTo(p[i]!, p[i + 1]!);
      else g.moveTo(p[0]!, p[1]!);
    g.closePath();
  };
  shape(inks.main, () => poly(230, 400, 325, 400, 345, 535, 455, 400, 560, 400, 375, 620, 265, 620));
  shape(inks.second ?? inks.main, () => {
    poly(600, 400, 880, 400, 850, 470, 755, 470, 692, 620, 597, 620, 660, 470, 570, 470);
  });
  shape(
    inks.main,
    () => {
      g.moveTo(190, 760);
      g.bezierCurveTo(420, 700, 700, 690, 900, 560);
      g.bezierCurveTo(740, 760, 430, 800, 190, 760);
    },
    undefined,
  );
  shape(
    inks.second ?? inks.main,
    () => {
      g.arc(500, 240, 90, 0, 7);
      g.moveTo(555, 240);
      g.arc(500, 240, 55, 0, 7);
    },
    undefined,
  );
  shape(inks.main, () => g.arc(500, 240, 18, 0, 7), undefined);
  return { width: size, height: size, data: new Uint8ClampedArray(g.getImageData(0, 0, size, size).data.buffer) };
}

/** Invented icons with a dark outline, a shaded inside, a white shine and a soft shadow. Corners are in parts of 1. */
export const ICONS: Record<
  'bolt' | 'star' | 'arrow' | 'gem' | 'coin' | 'heart',
  { corners: [number, number][]; rim: [string, string]; inside: [string, string, string] }
> = {
  bolt: {
    corners: [
      [0.34, 0.14],
      [0.72, 0.12],
      [0.58, 0.4],
      [0.8, 0.4],
      [0.34, 0.88],
      [0.44, 0.56],
      [0.22, 0.56],
    ],
    rim: ['#4a1400', '#9a3a00'],
    inside: ['#ffe27a', '#ffa81e', '#f06a00'],
  },
  star: {
    corners: Array.from({ length: 10 }, (_, i) => {
      const a = -Math.PI / 2 + (i * Math.PI) / 5,
        r = i % 2 ? 0.18 : 0.39;
      return [0.5 + r * Math.cos(a), 0.52 + r * Math.sin(a)];
    }),
    rim: ['#7a2a00', '#c85a00'],
    inside: ['#fff27a', '#ffc81e', '#f08a00'],
  },
  arrow: {
    corners: [
      [0.14, 0.39],
      [0.515, 0.39],
      [0.515, 0.2],
      [0.875, 0.5],
      [0.515, 0.8],
      [0.515, 0.61],
      [0.14, 0.61],
    ],
    rim: ['#0b4a12', '#128a22'],
    inside: ['#b6ff6a', '#4fe03c', '#14a032'],
  },
  gem: {
    corners: [
      [0.28, 0.2],
      [0.72, 0.2],
      [0.89, 0.42],
      [0.5, 0.84],
      [0.11, 0.42],
    ],
    rim: ['#063a5a', '#0a6a9a'],
    inside: ['#c8fbff', '#3cd8ff', '#0a8cf0'],
  },
  coin: { corners: [], rim: ['#8a4a00', '#b86a08'], inside: ['#fff3a0', '#ffd23c', '#f0a010'] },
  heart: { corners: [], rim: ['#5a0018', '#98002c'], inside: ['#ff9ab0', '#ff3c5c', '#c80a32'] },
};
export async function glossyIcon(name: keyof typeof ICONS, size: number, ground = '#ffffff', lettering = false): Promise<Raster> {
  const S = 640,
    big = createCanvas(S, S),
    g: SKRSContext2D = big.getContext('2d'),
    { corners, rim, inside } = ICONS[name];
  const outline = () => {
    g.beginPath();
    if (corners.length) corners.forEach(([x, y], i) => (i ? g.lineTo(x * S, y * S) : g.moveTo(x * S, y * S)));
    else if (name === 'coin') g.arc(S / 2, S / 2, S * 0.34, 0, Math.PI * 2);
    else {
      g.moveTo(320, 540);
      g.bezierCurveTo(60, 340, 90, 110, 230, 120);
      g.bezierCurveTo(290, 124, 320, 190, 320, 190);
      g.bezierCurveTo(320, 190, 350, 124, 410, 120);
      g.bezierCurveTo(550, 110, 580, 340, 320, 540);
    }
    g.closePath();
  };
  const fade = (x0: number, y0: number, x1: number, y1: number, colors: string[]) => {
    const f = g.createLinearGradient(x0, y0, x1, y1);
    colors.forEach((c, i) => f.addColorStop(i / (colors.length - 1), c));
    return f;
  };
  g.fillStyle = ground;
  g.fillRect(0, 0, S, S);
  g.lineJoin = 'round';
  g.lineWidth = 64;
  g.strokeStyle = fade(0, 80, 0, 560, [rim[1], rim[0]]);
  g.shadowColor = `${rim[1]}66`;
  g.shadowBlur = 18;
  outline();
  g.stroke();
  g.shadowBlur = 0;
  outline();
  g.clip();
  g.fillStyle = fade(120, 80, 520, 560, inside);
  g.fillRect(0, 0, S, S);
  g.globalAlpha = 0.5;
  g.fillStyle = inside[2];
  g.beginPath();
  g.moveTo(0, S);
  g.lineTo(S, 180);
  g.lineTo(S, S);
  g.fill();
  g.globalAlpha = 0.95;
  g.strokeStyle = '#ffffff';
  g.lineWidth = 18;
  g.translate(5, 6);
  outline();
  g.stroke();
  if (lettering) {
    g.globalAlpha = 1;
    g.fillStyle = '#ffffff';
    g.fillRect(200, 260, 40, 130);
    g.fillRect(270, 260, 40, 130);
    g.fillRect(270, 350, 90, 40);
    g.fillRect(390, 260, 40, 130);
  }
  const small = createCanvas(size, size),
    s = small.getContext('2d');
  s.imageSmoothingQuality = 'high';
  s.drawImage(big, 0, 0, size, size);
  return asJpeg({ width: size, height: size, data: new Uint8ClampedArray(s.getImageData(0, 0, size, size).data.buffer) }, 88);
}

export async function asJpeg(r: Raster, quality: number): Promise<Raster> {
  const c = createCanvas(r.width, r.height),
    g = c.getContext('2d'),
    img = g.createImageData(r.width, r.height);
  img.data.set(r.data);
  g.putImageData(img, 0, 0);
  g.drawImage(await loadImage(c.toBuffer('image/jpeg', quality)), 0, 0);
  return { width: r.width, height: r.height, data: new Uint8ClampedArray(g.getImageData(0, 0, r.width, r.height).data.buffer) };
}

/** A drawing in chalk or light pencil on a dark board, photographed with a phone. */
export async function chalkPhoto(size: number, look: PhoneLook, board: [number, number, number] = [44, 62, 54]): Promise<{ photo: Raster; drawing: Rendered }> {
  const drawing = renderDrawing(penDrawing('black', 'light'), size),
    { width, height, data } = drawing.image,
    out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const mark = Math.max(0, Math.min(1, (235 - data[i + 1]!) / 190));
    for (let k = 0; k < 3; k++) out[i + k] = board[k]! + (238 - board[k]!) * mark + ((data[i + k]! * 7 + i) % 9) - 4;
    out[i + 3] = 255;
  }
  return { photo: await phonePhoto({ width, height, data: out }, look), drawing };
}
