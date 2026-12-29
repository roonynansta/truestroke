import type { Point } from '@truestroke/core';
import { create } from 'zustand';

export interface Viewport {
  /** Screen position of the canvas origin, in CSS pixels. */
  x: number;
  y: number;
  zoom: number;
  width: number;
  height: number;
}

export const useViewport = create<Viewport>(() => ({ x: 0, y: 0, zoom: 1, width: 0, height: 0 }));
export const toScreen = (v: Viewport, p: Point): Point => ({ x: p.x * v.zoom + v.x, y: p.y * v.zoom + v.y });
export const toCanvas = (v: Viewport, p: Point): Point => ({ x: (p.x - v.x) / v.zoom, y: (p.y - v.y) / v.zoom });

export const MIN_ZOOM = 0.02,
  MAX_ZOOM = 64;
