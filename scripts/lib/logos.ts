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
  shape(inks.main, () => poly(200, 640, 300, 400, 400, 400, 440, 520, 490, 400, 570, 400, 470, 640, 390, 640, 340, 500, 285, 640));
  shape(inks.second ?? inks.main, () => {
    poly(560, 640, 660, 400, 850, 400, 822, 465, 720, 465, 700, 515, 780, 515, 752, 580, 672, 580, 647, 640);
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
