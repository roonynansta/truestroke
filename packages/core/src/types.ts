/** RGBA image, row-major, 4 bytes per pixel. Structurally compatible with DOM ImageData. */
export interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Single-channel 8-bit image. */
export interface Gray {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Four corners, clockwise from top-left. */
export type Quad = [Point, Point, Point, Point];

/** Reports a real pipeline stage; `fraction` is 0..1 of the whole job. */
export type ProgressFn = (stage: string, fraction: number) => void;

export const noProgress: ProgressFn = () => {};
