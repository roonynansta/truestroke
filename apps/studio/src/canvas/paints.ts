import type { Layer, LightState, Rect, Surface, VectorObject } from '@truestroke/core';
import { isPainted, lightSurface, makeSurface, patternUnit } from '@truestroke/core';
import { Cancelled, paintEngine } from '../engine/client';

export interface Look {
  light: LightState | null;
  page: { width: number; height: number };
  /** Finished pictures for an export; the screen makes its own. */
  images?: ReadonlyMap<string, Painted>;
  /** Small pictures only, for thumbnails. */
  small?: boolean;
}
export interface Painted {
  image: CanvasImageSource;
  box: Rect;
}
interface Entry {
  rough?: { surface: Surface; key: string; canvas: HTMLCanvasElement };
  fine?: Painted & { key: string };
}

/** Longest side of the quick picture shown at once, and of the sharp one that follows it. */
const ROUGH = 480,
  FINE = 1900;
const made = new WeakMap<VectorObject, Entry>(),
  names = new WeakMap<VectorObject, string>();
let count = 0,
  waiting = new Map<VectorObject, Look>(),
  timer = 0,
  running = false,
  repaint: () => void = () => {};

export const onPainted = (f: () => void): void => {
  repaint = f;
};
/** Called before each repaint: only what is on screen is worth sharpening. */
export const forgetWaiting = (): void => {
  waiting = new Map();
};

const lamp = (l: LightState | null): string => (l?.on && l.strength > 0 ? `${Math.round(l.x)} ${Math.round(l.y)} ${l.strength} ${l.look}` : 'off');
const scaleFor = (page: Look['page'], side: number): number => Math.min(1, side / Math.max(page.width, page.height));

/** The picture of a coloured area for the screen: a quick one straight away, a sharp one as soon as it is ready. */
export function painted(o: VectorObject, look: Look): Painted | null {
  const own = look.images?.get(o.id);
  if (own) return own;
  if (!o.fill) return null;
  const key = lamp(look.light);
  let e = made.get(o);
  if (!e) made.set(o, (e = {}));
  if (e.fine?.key === key) return e.fine;
  if (!look.small) {
    waiting.set(o, look);
    clearTimeout(timer);
    timer = window.setTimeout(sharpen, 130);
  }
  if (e.rough?.key !== key) {
    const surface = e.rough?.surface ?? makeSurface(o, o.fill, patternUnit(look.page.width, look.page.height), scaleFor(look.page, ROUGH));
    if (!surface) return null;
    const canvas = e.rough?.canvas ?? document.createElement('canvas'),
      r = lightSurface(surface, o.fill, look.light, look.page);
    canvas.width = r.width;
    canvas.height = r.height;
    canvas.getContext('2d')!.putImageData(new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.width, r.height), 0, 0);
    e.rough = { surface, key, canvas };
  }
  return { image: e.rough!.canvas, box: e.rough!.surface.box };
}

async function paint(o: VectorObject, look: Look, k: number): Promise<Painted> {
  let name = names.get(o);
  if (!name) names.set(o, (name = `${++count}`));
  const { bitmap, box } = await paintEngine.run('paint', { key: `${name} ${k}`, object: o, light: look.light, page: look.page, k });
  return { image: bitmap, box };
}

async function sharpen(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (let next = waiting.entries().next(); !next.done; next = waiting.entries().next()) {
      const [o, look] = next.value;
      waiting.delete(o);
      const done = await paint(o, look, scaleFor(look.page, FINE)),
        e = made.get(o);
      if (!e) continue;
      if (e.fine) (e.fine.image as ImageBitmap).close();
      e.fine = { ...done, key: lamp(look.light) };
      repaint();
    }
  } catch (e) {
    // The quick pictures stay on screen; the export makes its own.
    if (!(e instanceof Cancelled)) console.warn(e);
  } finally {
    running = false;
  }
}

/** Every coloured area at the size an export needs. */
export async function paintAll(layers: Layer[], look: Look, k: number): Promise<Map<string, Painted>> {
  const out = new Map<string, Painted>();
  for (const l of layers)
    if (l.type === 'vector') for (const o of l.objects) if (o.visible && isPainted(o, look.light)) out.set(o.id, await paint(o, look, Math.min(k, 4)));
  return out;
}
