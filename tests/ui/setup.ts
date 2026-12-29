/**
 * Runs the studio without a browser: jsdom for the page, @napi-rs/canvas for real pixels, and the
 * engine worker's own code called in-process. Layout and CSS are not covered here; tests/e2e does that.
 */
import 'fake-indexeddb/auto';
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { createCanvas, Image, ImageData as NapiImageData, Path2D as NapiPath2D, DOMMatrix as NapiMatrix, loadImage } from '@napi-rs/canvas';
import type { Canvas } from '@napi-rs/canvas';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { createEngineHost } from '../../apps/studio/src/engine/host';
import type { Request } from '../../apps/studio/src/engine/protocol';

configure({ asyncUtilTimeout: 12_000, getElementError: (m) => new Error(m ?? 'not found') });
const g = globalThis as unknown as Record<string, unknown>;
const real = new WeakMap<HTMLCanvasElement, Canvas>();
export const surfaceOf = (c: HTMLCanvasElement): Canvas => {
  let r = real.get(c);
  if (!r || r.width !== c.width || r.height !== c.height) {
    r = createCanvas(c.width || 1, c.height || 1);
    real.set(c, r);
  }
  return r;
};
const unwrap = (v: unknown): unknown =>
  v instanceof HTMLCanvasElement ? surfaceOf(v) : v && typeof v === 'object' && 'src_' in v ? (v as { src_: unknown }).src_ : v;
const contexts = new WeakMap<HTMLCanvasElement, unknown>();
/** Like a real context, it survives the canvas being resized. */
function context(el: HTMLCanvasElement) {
  const hit = contexts.get(el);
  if (hit) return hit;
  const now = () => surfaceOf(el).getContext('2d') as unknown as Record<string, unknown>;
  const proxy = new Proxy(
    {},
    {
      get: (_, k) => {
        const t = now(),
          v = t[k as string];
        return k === 'canvas' ? el : typeof v === 'function' ? (...a: unknown[]) => (v as (...x: unknown[]) => unknown).apply(t, a.map(unwrap)) : v;
      },
      set: (_, k, v) => {
        now()[k as string] = v;
        return true;
      },
    },
  );
  contexts.set(el, proxy);
  return proxy;
}
HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
  return context(this);
} as never;
HTMLCanvasElement.prototype.toBlob = function (this: HTMLCanvasElement, done: BlobCallback, type = 'image/png', q?: number) {
  const b =
    type === 'image/jpeg'
      ? surfaceOf(this).toBuffer('image/jpeg', Math.round((q ?? 0.9) * 100))
      : type === 'image/webp'
        ? surfaceOf(this).toBuffer('image/webp')
        : surfaceOf(this).toBuffer('image/png');
  done(new Blob([new Uint8Array(b)], { type }));
} as never;
HTMLCanvasElement.prototype.toDataURL = function (this: HTMLCanvasElement) {
  return `data:image/png;base64,${surfaceOf(this).toBuffer('image/png').toString('base64')}`;
} as never;

class Off {
  c: Canvas;
  constructor(
    public width: number,
    public height: number,
  ) {
    this.c = createCanvas(width, height);
  }
  get src_() {
    return this.c;
  }
  getContext() {
    const t = this.c.getContext('2d') as unknown as Record<string, unknown>;
    return new Proxy(t, {
      get: (o, k) =>
        typeof o[k as string] === 'function' ? (...a: unknown[]) => (o[k as string] as (...x: unknown[]) => unknown).apply(o, a.map(unwrap)) : o[k as string],
      set: (o, k, v) => {
        o[k as string] = v;
        return true;
      },
    });
  }
  async convertToBlob({ type = 'image/png' } = {}) {
    return new Blob([new Uint8Array(this.c.toBuffer(type as 'image/png'))], { type });
  }
  transferToImageBitmap() {
    return { width: this.width, height: this.height, src_: this.c, close() {} };
  }
}
const matrix = NapiMatrix as unknown;
// Node's own Blob survives structured cloning, which the in-memory database uses.
Object.assign(g, {
  Blob: NodeBlob,
  File: NodeFile,
  Path2D: NapiPath2D,
  DOMMatrix: matrix,
  ImageData: NapiImageData,
  OffscreenCanvas: Off,
  createImageBitmap: async (v: Blob | { data: Uint8ClampedArray; width: number; height: number }) => {
    if ('data' in v) {
      const c = createCanvas(v.width, v.height);
      c.getContext('2d').putImageData(new NapiImageData(v.data, v.width, v.height), 0, 0);
      return { width: v.width, height: v.height, src_: c, close() {} };
    }
    const i = await loadImage(Buffer.from(await v.arrayBuffer()));
    if (!(i instanceof Image) || !i.width) throw new Error('decode');
    return { width: i.width, height: i.height, src_: i, close() {} };
  },
  ResizeObserver: class {
    constructor(private f: () => void) {}
    observe() {
      this.f();
    }
    disconnect() {}
    unobserve() {}
  },
  matchMedia: (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
});
Element.prototype.setPointerCapture = () => {};
Element.prototype.hasPointerCapture = () => true;
Element.prototype.getBoundingClientRect = function () {
  return { x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON() {} } as DOMRect;
};
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};
URL.createObjectURL = () => 'blob:test';
URL.revokeObjectURL = () => {};
class PE extends MouseEvent {
  pointerId: number;
  pointerType: string;
  pressure: number;
  constructor(t: string, i: PointerEventInit = {}) {
    super(t, i);
    this.pointerId = i.pointerId ?? 1;
    this.pointerType = i.pointerType ?? 'mouse';
    this.pressure = i.pressure ?? 0.5;
  }
  getCoalescedEvents() {
    return [];
  }
}
g.PointerEvent = PE;

/** The engine host that the real worker runs, called in-process. */
class InProcessWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror = null;
  private gone = false;
  private run = createEngineHost((data) => void (this.gone || setTimeout(() => this.gone || this.onmessage?.({ data }), 0)));
  postMessage(d: Request) {
    setTimeout(() => this.gone || void this.run(d), 0);
  }
  terminate() {
    this.gone = true;
  }
}
g.Worker = InProcessWorker;
vi.spyOn(window, 'confirm').mockReturnValue(true);
afterEach(cleanup);

const TOKENS: Record<string, string> = {
  '--workspace': '#111213',
  '--accent': '#8fd0ea',
  '--accent-ink': '#1f86ad',
  '--proof': '#e8806a',
  '--border': '#303337',
  '--panel': '#1d1f21',
  '--text': '#eae8e3',
};
for (const [k, v] of Object.entries(TOKENS)) document.documentElement.style.setProperty(k, v);
