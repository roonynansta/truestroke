import { clamp, median } from '../math';

type F64 = Float64Array<ArrayBuffer>;

/**
 * Fair curves: the calmest line that still follows the hand.
 *
 * A piece of line is treated as a springy strip pulled towards the drawn samples. It starts out as stiff
 * as its length allows, so every wobble is ironed flat. Wherever it then strays further than `band` from
 * what was drawn, a real bend was missed, and the strip is made softer there, and only there, until it
 * follows. Wobbles smaller than the band therefore vanish whatever their length, while bends larger than
 * it stay. A last step puts back what the stiffness took off the real bends, so shapes do not shrink.
 */
export interface FairOptions {
  /** How far the calm line may stray from the drawn one, in pixels, however shaky the hand. */
  band: number;
  /** The band as a multiple of the shake found in the line itself: a steady hand is trusted more. */
  trust: number;
  /** Longest wavelength that may be ironed out, in pixels. */
  longest: number;
  /** Shortest wavelength, in pixels: below it everything is always ironed out. */
  shortest: number;
  closed: boolean;
  /** Hold the first and last sample where they are. */
  pinStart: boolean;
  pinEnd: boolean;
}

export function fairCurve(x: Float64Array, y: Float64Array, step: number, o: FairOptions): { x: F64; y: F64 } {
  const n = x.length;
  if (n < 5 || o.band <= 0) return { x: Float64Array.from(x), y: Float64Array.from(y) };
  // Work on fewer samples; tremor finer than this was calmed before.
  const skip = Math.max(1, Math.floor(o.shortest / 6 / step));
  const inner = o.closed ? Math.max(8, Math.round(n / skip)) : Math.max(4, Math.round((n - 1) / skip)) + 1;
  const ratio = o.closed ? n / inner : (n - 1) / (inner - 1);
  const h = step * ratio;
  const pick = (v: Float64Array) => {
    const out = new Float64Array(inner);
    for (let i = 0; i < inner; i++) {
      const at = i * ratio,
        k = Math.floor(at),
        t = at - k,
        a = v[k % n]!,
        b = o.closed ? v[(k + 1) % n]! : v[Math.min(n - 1, k + 1)]!;
      out[i] = a + (b - a) * t;
    }
    return out;
  };
  let sx = pick(x),
    sy = pick(y);
  // A closed line is laid out with its own ends repeated on both sides, so there is no seam.
  const wrap = o.closed ? inner : 0;
  if (wrap) {
    const tile = (v: F64) => Float64Array.from({ length: inner * 3 }, (_, i) => v[i % inner]!);
    sx = tile(sx);
    sy = tile(sy);
  }
  const m = sx.length;
  const pull = new Float64Array(m).fill(1);
  if (!o.closed) {
    if (o.pinStart) pull[0] = 1e7;
    if (o.pinEnd) pull[m - 1] = 1e7;
  }
  const total = h * (o.closed ? inner : inner - 1);
  const top = Math.log(Math.max(o.shortest, Math.min(o.longest, total * (o.closed ? 0.9 : 1.6)))),
    low = Math.log(o.shortest);
  // Local stiffness, as the logarithm of the wavelength where the strip starts to give.
  let give = new Float64Array(m).fill(top);
  const strip = new Strip(m);
  const band = Math.min(o.band, 0.35 * (o.shortest / 6) + o.trust * shake(strip, sx, sy, h, o.shortest * 14, wrap, inner));
  let fx = sx,
    fy = sy;
  for (let round = 0; round < 40; round++) {
    strip.build(pull, give, h);
    fx = strip.solve(sx, pull);
    fy = strip.solve(sy, pull);
    let miss = false;
    const cut = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      const d = Math.hypot(fx[i]! - sx[i]!, fy[i]! - sy[i]!);
      if (d <= band || give[i]! <= low) continue;
      miss = true;
      const by = clamp(0.35 * Math.log(d / band) + 0.05, 0.05, 0.4);
      // A bend is softened as a whole: a quarter wave to each side of where it was missed.
      const r = Math.max(1, Math.round(Math.exp(give[i]!) / 5 / h));
      for (let k = Math.max(0, i - r); k <= Math.min(m - 1, i + r); k++) if (cut[k]! < by) cut[k] = by;
    }
    if (!miss) break;
    give = ease(
      give.map((v, i) => Math.max(low, v - cut[i]!)),
      h,
    );
  }
  strip.build(pull, give, h);
  // What a stiff strip takes off a real bend is given back; a wobble leaves almost nothing to give back.
  for (let k = 0; k < 3; k++) {
    const bx = strip.solve(
        sx.map((v, i) => v - fx[i]!),
        pull,
      ),
      by = strip.solve(
        sy.map((v, i) => v - fy[i]!),
        pull,
      );
    fx = fx.map((v, i) => v + bx[i]!);
    fy = fy.map((v, i) => v + by[i]!);
  }
  const spread = (v: F64) => {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const at = i / ratio + wrap,
        k = Math.min(m - 2, Math.floor(at)),
        t = at - k;
      // Catmull-Rom between the working samples.
      const a = v[Math.max(0, k - 1)]!,
        b = v[k]!,
        c = v[k + 1]!,
        d = v[Math.min(m - 1, k + 2)]!;
      out[i] = 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    }
    return out;
  };
  const rx = spread(fx),
    ry = spread(fy);
  if (!o.closed) {
    if (o.pinStart) {
      rx[0] = x[0]!;
      ry[0] = y[0]!;
    }
    if (o.pinEnd) {
      rx[n - 1] = x[n - 1]!;
      ry[n - 1] = y[n - 1]!;
    }
  }
  return { x: rx, y: ry };
}

/** How much a line trembles: its usual distance from a version calmed over about one wobble. */
function shake(strip: Strip, x: F64, y: F64, h: number, wave: number, from: number, n: number): number {
  const m = x.length,
    pull = new Float64Array(m).fill(1);
  strip.build(pull, new Float64Array(m).fill(Math.log(wave)), h);
  let fx = strip.solve(x, pull),
    fy = strip.solve(y, pull);
  const bx = strip.solve(
      x.map((v, i) => v - fx[i]!),
      pull,
    ),
    by = strip.solve(
      y.map((v, i) => v - fy[i]!),
      pull,
    );
  fx = fx.map((v, i) => v + bx[i]!);
  fy = fy.map((v, i) => v + by[i]!);
  const d: number[] = [];
  for (let i = from; i < from + n; i++) d.push(Math.hypot(fx[i]! - x[i]!, fy[i]! - y[i]!));
  return median(d);
}

/** Keeps stiffness from jumping: it may double only over about its own length. */
function ease(v: F64, h: number): F64 {
  const out = v.slice(),
    n = out.length;
  for (let i = 1; i < n; i++) out[i] = Math.min(out[i]!, out[i - 1]! + (1.2 * h) / Math.exp(out[i - 1]!));
  for (let i = n - 2; i >= 0; i--) out[i] = Math.min(out[i]!, out[i + 1]! + (1.2 * h) / Math.exp(out[i + 1]!));
  return out;
}

/** Solves (W + D'SD) p = W v, where D takes third differences: seven bands, factored once per stiffness. */
class Strip {
  private readonly a: F64[];
  constructor(private readonly n: number) {
    this.a = Array.from({ length: 4 }, () => new Float64Array(n));
  }
  build(pull: F64, give: F64, h: number): void {
    const { n, a } = this;
    for (const b of a) b.fill(0);
    a[0]!.set(pull);
    const D = [-1, 3, -3, 1];
    for (let i = 0; i + 3 < n; i++) {
      const s = Math.pow(Math.exp((give[i + 1]! + give[i + 2]!) / 2) / (2 * Math.PI * h), 6);
      for (let r = 0; r < 4; r++) for (let c = 0; c <= r; c++) a[r - c]![i + r]! += s * D[r]! * D[c]!;
    }
    // Cholesky, a[k][i] holding L(i, i-k).
    for (let i = 0; i < n; i++) {
      for (let k = Math.min(3, i); k >= 0; k--) {
        const j = i - k;
        let v = a[k]![i]!;
        for (let q = k + 1; q <= Math.min(3, i); q++) if (q - k <= 3) v -= a[q]![i]! * a[q - k]![j]!;
        a[k]![i] = k ? v / a[0]![j]! : Math.sqrt(Math.max(1e-12, v));
      }
    }
  }
  solve(v: F64, pull: F64): F64 {
    const { n, a } = this,
      p = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = v[i]! * pull[i]!;
      for (let k = 1; k <= Math.min(3, i); k++) s -= a[k]![i]! * p[i - k]!;
      p[i] = s / a[0]![i]!;
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = p[i]!;
      for (let k = 1; k <= 3 && i + k < n; k++) s -= a[k]![i + k]! * p[i + k]!;
      p[i] = s / a[0]![i]!;
    }
    return p;
  }
}
