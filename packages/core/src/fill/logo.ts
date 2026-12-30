import type { Raster } from '../types';
import { clamp, lerp, smoothstep } from '../math';
import { boxBlur } from '../image/ops';
import type { FillStyle, LightState } from './style';
import type { Surface } from './paint';

/**
 * The looks of drawn game logos.
 *
 * Everything follows from two things: how far a spot lies from the edge of its area, and which way that edge faces.
 * Upper edges catch the light and carry a white gloss line that swells and tapers like a brush stroke; lower ones fall
 * into a deeper tone of the same hue, with a thin bounce of light along the very rim.
 */
export interface Form {
  /** Distance to the edge in pixels, softened a little so that highlights get clean edges. */
  far: Float32Array;
  /** The same, softened further: which way the nearest edge faces, without the pixel stairs. */
  slope: Float32Array;
  /** Width of the bevel in pixels. */
  bevel: number;
}

/** `most` is the widest bevel that suits the page, in pixels. */
export function formOf(far: Float32Array, inside: Uint8Array, w: number, h: number, style: FillStyle, most: number, loops: Float64Array[]): Form {
  let deep = 0;
  for (const d of far) if (d > deep) deep = d;
  const bevel = Math.max(1, style.raise * Math.min(deep, most) * 1.15),
    r = Math.max(1, Math.round(bevel * 0.05)),
    wide = Math.max(2, Math.round(bevel * 0.24));
  const signed = trueDistance(far, inside, w, h, loops, bevel * 2.4 + 2);
  const soft = boxBlur(boxBlur(signed, w, h, r), w, h, r);
  return { far: soft, slope: boxBlur(boxBlur(soft, w, h, wide), w, h, wide), bevel };
}

/**
 * Distances measured from the outline itself instead of from whole pixels, so that highlights run without stairs. Each
 * pixel near the edge learns from its neighbours which piece of the outline is nearest (dead reckoning, two sweeps).
 * Outside the area they run on below zero.
 */
function trueDistance(far: Float32Array, inside: Uint8Array, w: number, h: number, loops: Float64Array[], limit: number): Float32Array {
  const out = far.slice();
  let count = 0;
  for (const p of loops) count += p.length / 2;
  const ax = new Float64Array(count),
    ay = new Float64Array(count),
    dx = new Float64Array(count),
    dy = new Float64Array(count);
  let k = 0;
  for (const p of loops)
    for (let i = 0; i < p.length; i += 2, k++) {
      const j = (i + 2) % p.length;
      ax[k] = p[i]!;
      ay[k] = p[i + 1]!;
      dx[k] = p[j]! - p[i]!;
      dy[k] = p[j + 1]! - p[i + 1]!;
    }
  const near = new Int32Array(w * h).fill(-1),
    dist = new Float32Array(w * h).fill(1e6);
  const measure = (s: number, x: number, y: number): number => {
    const sx = dx[s]!,
      sy = dy[s]!,
      px = x + 0.5 - ax[s]!,
      py = y + 0.5 - ay[s]!,
      l = sx * sx + sy * sy,
      t = l ? Math.max(0, Math.min(1, (px * sx + py * sy) / l)) : 0,
      ex = px - sx * t,
      ey = py - sy * t;
    return Math.sqrt(ex * ex + ey * ey);
  };
  for (let s = 0; s < count; s++) {
    const n = Math.max(1, Math.ceil(Math.hypot(dx[s]!, dy[s]!) * 1.5));
    for (let q = 0; q <= n; q++) {
      const x = Math.floor(ax[s]! + (dx[s]! * q) / n),
        y = Math.floor(ay[s]! + (dy[s]! * q) / n);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = y * w + x,
        d = measure(s, x, y);
      if (d < dist[i]!) {
        dist[i] = d;
        near[i] = s;
      }
    }
  }
  const look = (i: number, x: number, y: number, j: number) => {
    const s = near[j]!;
    if (s < 0 || s === near[i] || dist[j]! > dist[i]!) return;
    const d = measure(s, x, y);
    if (d < dist[i]!) {
      dist[i] = d;
      near[i] = s;
    }
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (far[i]! > limit) continue;
      if (x > 0) look(i, x, y, i - 1);
      if (y > 0) {
        look(i, x, y, i - w);
        if (x > 0) look(i, x, y, i - w - 1);
        if (x < w - 1) look(i, x, y, i - w + 1);
      }
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (far[i]! > limit) continue;
      if (x < w - 1) look(i, x, y, i + 1);
      if (y < h - 1) {
        look(i, x, y, i + w);
        if (x > 0) look(i, x, y, i + w - 1);
        if (x < w - 1) look(i, x, y, i + w + 1);
      }
    }
  for (let i = 0; i < out.length; i++) {
    if (inside[i]) {
      if (far[i]! <= limit && near[i]! >= 0) out[i] = dist[i]!;
    } else out[i] = near[i]! >= 0 ? -Math.min(4, dist[i]!) : -4;
  }
  return out;
}

/** A deeper tone of the same colour: multiplied by itself, it gains strength instead of going grey. */
const deepen = (v: number, a: number, cool: number): number => v * (1 - a) + ((v * v) / 255) * 0.62 * a + cool * a;

export function shadeLogo(s: Surface, form: Form, style: FillStyle, light: LightState | null): Raster {
  const { width: w, height: h, color, inside, box } = s,
    { far, slope, bevel } = form,
    data = new Uint8ClampedArray(w * h * 4),
    on = !!light?.on && light.strength > 0,
    amount = on ? 0.55 + 0.75 * light!.strength : 0.85,
    comic = on && light!.look === 'comic',
    kind = style.material,
    shine = style.shine;
  // The lamp decides the side the light comes from; it always stays above, as in every logo.
  let lx = -0.36,
    ly = -0.93;
  if (on) {
    const dx = light!.x - (box.x + box.width / 2),
      dy = Math.min(light!.y - (box.y + box.height / 2), -0.35 * Math.abs(light!.x - (box.x + box.width / 2)) - 1),
      l = Math.hypot(dx, dy) || 1;
    lx = dx / l;
    ly = dy / l;
  }
  const at = (x: number, y: number) => slope[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]!;
  const reach = Math.max(1, Math.round(bevel * 0.12));
  const line = Math.max(1.1, bevel * 0.34),
    inset = bevel * 0.62;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        p = i * 4,
        q = i * 3,
        d = far[i]!;
      let r = color[q]!,
        g = color[q + 1]!,
        b = color[q + 2]!;
      if (inside[i] || d > -2) {
        const gx = at(x + reach, y) - at(x - reach, y),
          gy = at(x, y + reach) - at(x, y - reach),
          gl = Math.hypot(gx, gy) / (2 * reach),
          // 1 where the edge faces the lamp, -1 where it faces away; fades out on the plateau, where no edge is near.
          facing = gl > 0.02 ? (-(gx * lx + gy * ly) / (Math.hypot(gx, gy) || 1)) * smoothstep(0.05, 0.6, gl) : 0,
          rim = clamp(1 - d / bevel, 0, 1);
        let up: number,
          down: number,
          white = 0;
        if (kind === 'sunk') {
          // The frame around it throws its shadow in.
          const reachIn = clamp(1 - d / (bevel * 2.1), 0, 1);
          down = Math.max(0, facing + 0.25) * reachIn * reachIn * 0.95;
          up = Math.max(0, -facing - 0.2) * rim * 0.35;
        } else if (kind === 'carved') {
          // Flat facets with a crisp ridge.
          const face = 1 - smoothstep(bevel - 0.8, bevel + 0.8, d),
            ridge = 1 - smoothstep(0.6, Math.max(1.4, bevel * 0.12), Math.abs(d - bevel));
          up = Math.max(0, facing) * face * 0.62 + ridge * Math.max(0, facing + 0.3) * 0.5;
          down = Math.max(0, -facing) * face * 0.92 + (1 - Math.abs(facing)) * face * 0.16;
          white = ridge * Math.max(0, facing) * shine * 0.6;
        } else {
          const soft = rim * rim * (3 - 2 * rim);
          up = Math.max(0, facing) * soft * (kind === 'metal' ? 0.7 : 0.5);
          down = Math.max(0, -facing) * soft * (kind === 'metal' ? 0.85 : 0.72);
          if (kind === 'metal') {
            // A bright band above a dark horizon, as polished metal mirrors them, inside the bevel only.
            const t = s.along ? s.along[i]! : 0.5,
              flat = smoothstep(bevel * 0.85, bevel * 1.05, d) * 0.6;
            up += flat * (0.5 * (1 - smoothstep(0.1, 0.44, t)) + 0.3 * smoothstep(0.62, 0.95, t));
            down += flat * 0.75 * smoothstep(0.44, 0.5, t) * (1 - smoothstep(0.52, 0.82, t));
          }
          // The gloss line, widest where the edge faces the lamp.
          const taper = smoothstep(0.42, 0.92, facing),
            half = (line * taper) / 2;
          if (half > 0.2) white = (1 - smoothstep(half - 0.6, half + 0.6, Math.abs(d - inset))) * shine;
          // Light bounced back from below.
          const bounce = smoothstep(0.35, 0.9, -facing) * (1 - smoothstep(bevel * 0.1, bevel * 0.2, Math.abs(d - bevel * 0.3)));
          up += bounce * 0.42 * shine;
          down *= 1 - bounce * 0.8 * shine;
          // The upper part of the face mirrors the sky.
          if (kind === 'glossy' && s.along) up += 0.17 * shine * smoothstep(bevel * 0.95, bevel * 1.15, d) * (1 - smoothstep(0.44, 0.47, s.along[i]!));
        }
        if (comic) {
          up = up > 0.3 ? 0.42 : 0;
          down = down > 0.28 ? 0.6 : 0;
        }
        down = Math.min(1, down * amount);
        up = Math.min(0.85, up * amount);
        r = deepen(r, down, 6);
        g = deepen(g, down, 0);
        b = deepen(b, down, 14);
        r = lerp(r, 255, up);
        g = lerp(g, 252, up);
        b = lerp(b, 236, up);
        white = Math.min(0.95, white);
        r = lerp(r, 255, white);
        g = lerp(g, 255, white);
        b = lerp(b, 255, white);
      }
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  return { width: w, height: h, data };
}
