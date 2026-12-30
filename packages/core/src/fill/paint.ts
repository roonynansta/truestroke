import type { Raster, Rect } from '../types';
import { clamp, smoothstep } from '../math';
import { boxBlur } from '../image/ops';
import { fromHex } from '../image/ink';
import { distanceTransform } from '../extract/mask';
import type { VectorObject } from '../vector/object';
import { flatOf, objectBounds } from '../vector/object';
import type { Form } from './logo';
import { formOf, shadeLogo } from './logo';
import type { FillStyle, LightState } from './style';
import { isLogoLook } from './style';

// ---- Noise ----------------------------------------------------------------------------------------

/** Repeatable randomness from a grid position. */
function hash(x: number, y: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x: number, y: number): number {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    fx = x - ix,
    fy = y - iy,
    u = fx * fx * (3 - 2 * fx),
    v = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy),
    b = hash(ix + 1, iy),
    c = hash(ix, iy + 1),
    d = hash(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function cloud(x: number, y: number, octaves: number): number {
  let s = 0,
    k = 0.5,
    t = 0;
  for (let i = 0; i < octaves; i++) {
    s += noise(x, y) * k;
    t += k;
    k *= 0.5;
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 9.7;
  }
  return s / t;
}
/** Distance to the nearest cell centre, how much further the second one is, and which cell. */
const cell = { near: 0, edge: 0, id: 0 };
function cells(x: number, y: number, jitter = 1): void {
  const ix = Math.floor(x),
    iy = Math.floor(y);
  let a = 9,
    b = 9,
    id = 0;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const cx = ix + i,
        cy = iy + j,
        r = hash(cx, cy),
        dx = cx + 0.5 + (r - 0.5) * jitter - x,
        dy = cy + 0.5 + (hash(cx + 91, cy - 37) - 0.5) * jitter - y,
        d = dx * dx + dy * dy;
      if (d < a) {
        b = a;
        a = d;
        id = r;
      } else if (d < b) b = d;
    }
  cell.near = Math.sqrt(a);
  cell.edge = Math.sqrt(b) - cell.near;
  cell.id = id;
}

// ---- Materials ------------------------------------------------------------------------------------

/** One spot of a material: 0..1 from the first colour to the second, extra light or dark, relief, glow. */
interface Spot {
  mix: number;
  tone: number;
  bump: number;
  glow: number;
}
const spot: Spot = { mix: 0, tone: 0, bump: 0, glow: 0 };
const TAU = Math.PI * 2;
const wrap = (v: number) => v - Math.floor(v);

/**
 * `u, v` run in pattern units, already turned; `s, t` run 0..1 across the area along and across the turn;
 * `rim` is the distance to the edge in pattern units.
 */
function sample(kind: FillStyle['material'], u: number, v: number, s: number, t: number, rim: number): void {
  let mix = 0,
    tone = 0,
    bump = 0,
    glow = 0;
  switch (kind) {
    case 'flat':
      break;
    case 'gradient':
      mix = t;
      break;
    case 'glow':
      mix = smoothstep(0, 1, Math.hypot(s - 0.5, t - 0.5) * 1.75);
      break;
    case 'gold': {
      // A bright sky, a dark horizon and a warm ground, as polished metal mirrors them.
      const q = t + (cloud(u * 0.35, v * 0.35, 2) - 0.5) * 0.1;
      mix = q < 0.5 ? 0.85 * smoothstep(0.12, 0.5, q) : 0.75 * (1 - smoothstep(0.5, 0.86, q)) + 0.12;
      if (q >= 0.5 && q < 0.53) mix = 0.95;
      tone = q < 0.3 ? 0.35 * (1 - q / 0.3) : q > 0.8 ? 0.2 * smoothstep(0.8, 1, q) : 0;
      break;
    }
    case 'steel': {
      const lines = noise(u * 0.35, v * 26) * 0.6 + noise(u * 1.1 + 40, v * 60) * 0.4;
      mix = 0.25 + (lines - 0.5) * 0.5 + 0.25 * Math.sin(t * 9 + 0.6);
      bump = lines * 0.05;
      break;
    }
    case 'wood': {
      const w = v * 0.55 + (cloud(u * 0.09, v * 0.4, 3) - 0.5) * 3.4,
        ring = wrap(w),
        grain = noise(u * 0.7, v * 17);
      mix = 0.12 + 0.62 * smoothstep(0, 0.93, ring) * (1 - smoothstep(0.93, 1, ring)) + (grain - 0.5) * 0.35;
      bump = grain * 0.06;
      break;
    }
    case 'stone': {
      cells(u * 0.33 + (cloud(u * 0.6, v * 0.6, 2) - 0.5) * 0.9, v * 0.33 + (cloud(u * 0.6 + 50, v * 0.6, 2) - 0.5) * 0.9);
      const crack = 1 - smoothstep(0.02, 0.13, cell.edge),
        rough = cloud(u * 1.3, v * 1.3, 4);
      mix = 0.2 + (rough - 0.5) * 1.1 + (cell.id - 0.5) * 0.3 + crack * 0.8;
      bump = rough * 0.5 - crack * 0.4;
      break;
    }
    case 'brick': {
      const row = Math.floor(v * 0.8),
        x = u * 0.4 + (row & 1) * 0.5,
        bx = wrap(x),
        by = wrap(v * 0.8),
        gap = Math.min(Math.min(bx, 1 - bx) * 2, Math.min(by, 1 - by)),
        joint = 1 - smoothstep(0.05, 0.1, gap);
      mix = joint;
      tone = joint ? 0 : (hash(Math.floor(x), row) - 0.5) * 0.3 + (cloud(u * 2.5, v * 2.5, 2) - 0.5) * 0.25;
      bump = (1 - joint) * 0.35 + cloud(u * 3, v * 3, 2) * 0.12;
      break;
    }
    case 'grass': {
      const lean = cloud(u * 0.3, v * 0.3, 2) * 2,
        blade = noise(u * 7 + lean * 3 + v * 1.5, v * 1.7),
        fine = noise(u * 15 + v * 3 + 7, v * 3.3);
      mix = clamp(0.95 - blade * 0.8 - fine * 0.35 + (cloud(u * 0.4, v * 0.4, 2) - 0.5) * 0.5, 0, 1);
      tone = blade > 0.75 ? (blade - 0.75) * 1.1 : 0;
      bump = blade * 0.2;
      break;
    }
    case 'pitch': {
      const band = wrap(u * 0.16),
        mown = smoothstep(0.48, 0.5, band) - smoothstep(0.98, 1, band);
      mix = mown * 0.85 + (noise(u * 9, v * 2.2) - 0.5) * 0.3;
      break;
    }
    case 'fabric': {
      const a = Math.sin(u * TAU * 1.6),
        b = Math.sin(v * TAU * 1.6),
        over = a * b > 0 ? Math.abs(a) : Math.abs(b);
      mix = 0.75 - over * 0.65 + (noise(u * 6, v * 6) - 0.5) * 0.15;
      bump = over * 0.18;
      break;
    }
    case 'leather': {
      cells(u * 1.5, v * 1.5);
      const e = smoothstep(0, 0.28, cell.edge);
      mix = 0.6 - e * 0.6 + (cloud(u * 0.4, v * 0.4, 3) - 0.5) * 0.4;
      bump = e * 0.3;
      break;
    }
    case 'scales': {
      // Rows of rounds hanging down, each row lying over the one below it.
      const X = u * 0.62,
        Y = v * 0.62;
      let d = 1;
      for (let r = Math.ceil((Y - 0.6) / 0.4); r <= Math.ceil((Y + 0.6) / 0.4); r++) {
        const half = (r & 1) * 0.5,
          dx = X - (Math.round(X - half) + half);
        d = Math.hypot(dx, Y - r * 0.4) / 0.6;
        if (d < 1) break;
      }
      mix = 0.95 - 0.95 * smoothstep(0.05, 0.75, d) + smoothstep(0.86, 1, d) * 0.7;
      bump = 0.5 * (1 - smoothstep(0.8, 1, d)) * (0.5 + d * 0.5);
      break;
    }
    case 'dots': {
      const r = 0.12 + 0.62 * t,
        x = (u + v) * 0.95,
        y = (u - v) * 0.95,
        d = Math.hypot(wrap(x) - 0.5, wrap(y) - 0.5);
      mix = 1 - smoothstep(r - 0.05, r + 0.05, d);
      break;
    }
    case 'stripes': {
      const q = wrap(u * 0.4);
      mix = smoothstep(0.47, 0.5, q) - smoothstep(0.97, 1, q);
      break;
    }
    case 'checks':
      mix = (Math.floor(u * 0.5) + Math.floor(v * 0.5)) & 1;
      break;
    case 'camo': {
      const a = cloud(u * 0.28, v * 0.28, 3),
        b = cloud(u * 0.34 + 60, v * 0.34 + 20, 3);
      mix = a > 0.56 ? 1 : a > 0.47 ? 0.5 : 0;
      if (b > 0.62) tone = -0.4;
      break;
    }
    case 'crayon': {
      const stroke = noise(u * 0.45, v * 3.2) * 0.45 + cloud(u * 5, v * 6, 2) * 0.55;
      mix = smoothstep(0.42, 0.8, stroke) * 0.9;
      bump = -mix * 0.1;
      break;
    }
    case 'watercolour': {
      const w = cloud(u * 0.22, v * 0.22, 4),
        edge = 1 - smoothstep(0, 0.55, rim + (noise(u * 1.4, v * 1.4) - 0.5) * 0.25);
      mix = clamp(smoothstep(0.3, 0.72, w) * 0.85 - edge * 0.5, 0, 1);
      tone = -edge * 0.16 + (noise(u * 16, v * 16) - 0.5) * 0.06;
      break;
    }
    case 'ice': {
      cells(u * 0.3 + noise(u * 0.5, v * 0.5) * 0.5, v * 0.3);
      const crack = 1 - smoothstep(0.01, 0.05, cell.edge);
      mix = 0.15 + t * 0.55 + (cell.id - 0.5) * 0.45;
      tone = crack * 0.6 + (cloud(u * 0.8, v * 0.8, 3) - 0.5) * 0.25;
      bump = cell.id * 0.4 - crack * 0.2;
      break;
    }
    case 'lava': {
      const wx = u * 0.36 + (cloud(u * 0.7, v * 0.7, 2) - 0.5) * 0.8,
        wy = v * 0.36 + (cloud(u * 0.7 + 30, v * 0.7, 2) - 0.5) * 0.8;
      cells(wx, wy);
      const hot = 1 - smoothstep(0.03, 0.24, cell.edge);
      mix = hot;
      glow = hot;
      tone = hot > 0.75 ? (hot - 0.75) * 1.6 : (cloud(u * 2, v * 2, 3) - 0.5) * 0.25 * (1 - hot);
      bump = smoothstep(0.05, 0.4, cell.edge) * 0.6;
      break;
    }
    case 'space': {
      const n = cloud(u * 0.16, v * 0.16, 4);
      mix = smoothstep(0.42, 0.75, n) * 0.9;
      const x = u * 1.4,
        y = v * 1.4,
        r = hash(Math.floor(x), Math.floor(y));
      if (r > 0.86) {
        const d = Math.hypot(wrap(x) - 0.3 - 0.4 * hash(Math.floor(x) + 5, Math.floor(y)), wrap(y) - 0.3 - 0.4 * hash(Math.floor(x), Math.floor(y) + 5));
        tone = (1 - smoothstep(0.02, 0.05 + (r - 0.86) * 0.9, d)) * 0.95;
        glow = tone;
      }
      break;
    }
  }
  spot.mix = mix < 0 ? 0 : mix > 1 ? 1 : mix;
  spot.tone = tone;
  spot.bump = bump;
  spot.glow = glow;
}

// ---- Painting -------------------------------------------------------------------------------------

/** Which pixels lie inside a shape. Even-odd, sampled at pixel centres. */
export function insideShape(o: VectorObject, box: Rect, k: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h),
    rows: number[][] = Array.from({ length: h }, () => []);
  for (const p of o.paths) {
    const f = flatOf(p),
      n = f.length / 3;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n,
        ax = (f[i * 3]! - box.x) * k,
        ay = (f[i * 3 + 1]! - box.y) * k,
        bx = (f[j * 3]! - box.x) * k,
        by = (f[j * 3 + 1]! - box.y) * k;
      if (ay === by) continue;
      const top = Math.max(0, Math.ceil(Math.min(ay, by) - 0.5)),
        end = Math.min(h - 1, Math.ceil(Math.max(ay, by) - 0.5) - 1);
      for (let y = top; y <= end; y++) rows[y]!.push(ax + ((y + 0.5 - ay) * (bx - ax)) / (by - ay));
    }
  }
  rows.forEach((xs, y) => {
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = Math.max(0, Math.ceil(xs[i]! - 0.5)),
        to = Math.min(w - 1, Math.ceil(xs[i + 1]! - 0.5) - 1);
      if (to >= from) out.fill(1, y * w + from, y * w + to + 1);
    }
  });
  return out;
}

/** The part of a painted area that does not depend on the light. Kept, so that moving the lamp is quick. */
export interface Surface {
  width: number;
  height: number;
  /** Where it lies in the drawing, and pixels per document unit. */
  box: Rect;
  k: number;
  inside: Uint8Array;
  /** Colour before light, three bytes a pixel. */
  color: Uint8ClampedArray;
  /** How the surface leans: slopes in x and y. */
  lean: Float32Array;
  glow: Uint8Array;
  /** For the logo looks: the shape of the area, and 0..1 along its fade. */
  form?: Form;
  along?: Float32Array;
}

/** `unit` is the size of one pattern step in document units; `limit` the longest side in pixels. */
export function makeSurface(o: VectorObject, style: FillStyle, unit: number, k: number, part?: Rect): Surface | null {
  const b = part ?? objectBounds(o),
    own = objectBounds(o),
    whole = style.over ?? own;
  if (!b || !own || !whole) return null;
  const pad = 2 / k,
    box = { x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 },
    w = Math.max(1, Math.round(box.width * k)),
    h = Math.max(1, Math.round(box.height * k)),
    inside = insideShape(o, box, k, w, h),
    far = distanceTransform(inside, w, h),
    A = fromHex(o.color),
    B = fromHex(style.color2),
    color = new Uint8ClampedArray(w * h * 3),
    glow = new Uint8Array(w * h),
    a = (style.angle * Math.PI) / 180,
    ca = Math.cos(a),
    sa = Math.sin(a),
    cell = Math.max(1, unit * style.scale),
    cx = whole.x + whole.width / 2,
    cy = whole.y + whole.height / 2,
    // The area's size as seen along the pattern's turn.
    along = Math.max(1, Math.abs(whole.width * ca) + Math.abs(whole.height * sa)),
    across = Math.max(1, Math.abs(whole.width * sa) + Math.abs(whole.height * ca));
  if (isLogoLook(style.material)) {
    const run = new Float32Array(w * h),
      loops = o.paths.map((p) => {
        const f = flatOf(p);
        return Float64Array.from({ length: (f.length / 3) * 2 }, (_, i) => (i & 1 ? (f[(i >> 1) * 3 + 1]! - box.y) * k : (f[(i >> 1) * 3]! - box.x) * k));
      });
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x,
          dx = box.x + (x + 0.5) / k - cx,
          dy = box.y + (y + 0.5) / k - cy,
          t = clamp((dy * ca - dx * sa) / across + 0.5, 0, 1),
          mix = smoothstep(0.02, 0.98, t);
        run[i] = t;
        for (let c = 0; c < 3; c++) color[i * 3 + c] = A[c]! + (B[c]! - A[c]!) * mix;
      }
    return {
      width: w,
      height: h,
      box,
      k,
      inside,
      color,
      lean: new Float32Array(0),
      glow,
      along: run,
      form: formOf(far, inside, w, h, style, unit * style.scale * k, loops),
    };
  }
  let deep = 0;
  for (const d of far) if (d > deep) deep = d;
  // Relief in pixels: a dome that rises from the edge, plus the material's own bumps.
  let relief: Float32Array = new Float32Array(w * h);
  const swell = style.raise * Math.min(deep, unit * k * 6);
  if (swell > 0.5) {
    for (let i = 0; i < relief.length; i++)
      if (inside[i]) {
        const q = 1 - Math.min(1, far[i]! / swell);
        relief[i] = swell * 0.6 * Math.sqrt(1 - q * q);
      }
    const r = Math.max(1, Math.round(swell * 0.16));
    relief = boxBlur(boxBlur(relief, w, h, r), w, h, r);
  }
  const step = cell * k;
  const plain = style.material === 'flat';
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!inside[i]) {
        // The last pixels outside take the colour too; the crisp edge is cut later, from the curve itself.
        color[i * 3] = A[0];
        color[i * 3 + 1] = A[1];
        color[i * 3 + 2] = A[2];
        continue;
      }
      if (plain) {
        color[i * 3] = A[0];
        color[i * 3 + 1] = A[1];
        color[i * 3 + 2] = A[2];
        continue;
      }
      const dx = box.x + (x + 0.5) / k - cx,
        dy = box.y + (y + 0.5) / k - cy,
        p = dx * ca + dy * sa,
        q = dy * ca - dx * sa;
      sample(style.material, p / cell, q / cell, p / along + 0.5, q / across + 0.5, far[i]! / step);
      const { mix, tone } = spot;
      for (let c = 0; c < 3; c++) {
        let v = A[c]! + (B[c]! - A[c]!) * mix;
        v += tone > 0 ? (255 - v) * Math.min(1, tone) : v * Math.max(-1, tone);
        color[i * 3 + c] = v;
      }
      glow[i] = spot.glow * 255;
      relief[i]! += spot.bump * step * 0.35;
    }
  const lean = new Float32Array(w * h * 2);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!inside[i]) continue;
      const l = x > 0 && inside[i - 1] ? relief[i - 1]! : relief[i]!,
        r = x < w - 1 && inside[i + 1] ? relief[i + 1]! : relief[i]!,
        t = y > 0 && inside[i - w] ? relief[i - w]! : relief[i]!,
        d = y < h - 1 && inside[i + w] ? relief[i + w]! : relief[i]!;
      lean[i * 2] = (r - l) / 2;
      lean[i * 2 + 1] = (d - t) / 2;
    }
  spread(color, inside, w, h);
  return { width: w, height: h, box, k, inside, color, lean, glow };
}

/** Carries the edge colour two pixels outwards. */
function spread(color: Uint8ClampedArray, inside: Uint8Array, w: number, h: number): void {
  let known = inside;
  for (let round = 0; round < 2; round++) {
    const next = known.slice();
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (known[i]) continue;
        const j = x > 0 && known[i - 1] ? i - 1 : x < w - 1 && known[i + 1] ? i + 1 : y > 0 && known[i - w] ? i - w : y < h - 1 && known[i + w] ? i + w : -1;
        if (j < 0) continue;
        color.copyWithin(i * 3, j * 3, j * 3 + 3);
        next[i] = 1;
      }
    known = next;
  }
}

/**
 * Lights a surface. Shadows go towards a deeper, slightly cooler version of the colour, never to black, and the lamp
 * fades with distance across the page.
 */
export function lightSurface(s: Surface, style: FillStyle, light: LightState | null, page: { width: number; height: number }): Raster {
  const { width: w, height: h, color, lean, glow, inside, k, box } = s,
    data = new Uint8ClampedArray(w * h * 4);
  if (s.form) return shadeLogo(s, s.form, style, light);
  if (!light?.on || light.strength <= 0) {
    for (let i = 0, p = 0, q = 0; i < w * h; i++, p += 4, q += 3) {
      data[p] = color[q]!;
      data[p + 1] = color[q + 1]!;
      data[p + 2] = color[q + 2]!;
      data[p + 3] = 255;
    }
    return { width: w, height: h, data };
  }
  const size = Math.max(page.width, page.height),
    high = size * 0.32,
    lx = light.x,
    ly = light.y,
    amount = light.strength,
    comic = light.look === 'comic',
    gloss = 14 + style.shine * 60,
    flatZ = 1;
  for (let y = 0; y < h; y++) {
    const ty = ly - (box.y + (y + 0.5) / k);
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        p = i * 4,
        q = i * 3;
      // Pixels just outside borrow a neighbour's slope through the spread colour only; they are lit as flat.
      let nx = 0,
        ny = 0;
      if (inside[i]) {
        nx = -lean[i * 2]!;
        ny = -lean[i * 2 + 1]!;
      }
      const tx = lx - (box.x + (x + 0.5) / k),
        dist = Math.sqrt(tx * tx + ty * ty + high * high),
        n = Math.sqrt(nx * nx + ny * ny + flatZ),
        facing = (nx * tx + ny * ty + high) / (n * dist),
        // Straight up, a flat page would get `level`; everything is measured against that.
        level = high / dist,
        reach = 1 / (1 + ((dist - high) / size) * 0.75);
      let lit = (facing - level) * 1.35 + (reach - 0.82) * 1.1;
      // Half way between the lamp and the eye.
      const hz = high / dist + 1,
        hx = tx / dist,
        hy = ty / dist,
        spec = Math.max(0, (nx * hx + ny * hy + hz) / (n * Math.sqrt(hx * hx + hy * hy + hz * hz)));
      let flash = style.shine * Math.pow(spec, gloss) * reach;
      if (comic) {
        const step = (e: number, v: number) => smoothstep(e - 0.02, e + 0.02, v);
        lit = -0.42 * (1 - step(-0.16, lit)) + 0.22 * step(0.2, lit) - 0.16 * (1 - step(-0.42, lit));
        flash = style.shine > 0.02 ? 0.85 * step(0.55, flash / Math.max(0.05, style.shine)) * Math.min(1, style.shine * 2) : 0;
      }
      const own = glow[i]! / 255;
      lit *= amount * 1.25 * (1 - own * 0.85);
      flash *= amount * 1.3;
      let r = color[q]!,
        g = color[q + 1]!,
        b = color[q + 2]!;
      if (lit < 0) {
        const d = Math.min(0.72, -lit);
        r *= 1 - d;
        g *= 1 - d * 0.97;
        b *= 1 - d * 0.88;
      } else {
        const u = Math.min(0.6, lit * 0.8);
        r += (255 - r) * u;
        g += (252 - g) * u * 0.96;
        b += (238 - b) * u * 0.85;
      }
      data[p] = r + (255 - r) * flash;
      data[p + 1] = g + (255 - g) * flash;
      data[p + 2] = b + (250 - b) * flash;
      data[p + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

/** Size of one pattern step on a page, before the style's own scale. */
export const patternUnit = (width: number, height: number): number => Math.max(width, height) / 45;

/** True when an area is nothing but one even colour, so that it can stay a plain shape in every format. */
export const isPlain = (style: FillStyle | undefined, light: LightState | null | undefined): boolean =>
  !style || (style.material === 'flat' && (!light?.on || light.strength <= 0 || (style.raise <= 0 && style.shine <= 0)));

/** True when an area has to be drawn as pixels: a pattern, or a plain colour that the lamp shades. */
export const isPainted = (o: VectorObject, light: LightState | null | undefined): boolean => o.kind === 'shape' && !!o.fill && !isPlain(o.fill, light);

/** A finished area as pixels, ready to be cut out along its curve. */
export function paintFill(o: VectorObject, light: LightState | null, page: { width: number; height: number }, k: number): { raster: Raster; box: Rect } | null {
  if (!o.fill) return null;
  const s = makeSurface(o, o.fill, patternUnit(page.width, page.height), k);
  return s && { raster: lightSurface(s, o.fill, light, page), box: s.box };
}
