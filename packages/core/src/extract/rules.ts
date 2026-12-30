import type { Gray } from '../types';
import { clamp, median } from '../math';
import type { InkChannels, Rgb } from '../image/ink';

/** One printed line of ruled or squared paper. */
export interface PrintedLine {
  /** True when the line runs down the page rather than across it. */
  upright: boolean;
  /** Position across, every `STEP` pixels along; NaN where the line is not there. */
  at: Float32Array;
}
export interface PrintedLines {
  lines: PrintedLine[];
  /** Light taken away by the printing ink. */
  color: Rgb;
}
export const RULE_STEP = 4;
const STEP = RULE_STEP;

function halve(src: Gray): Gray {
  const w = src.width >> 1,
    h = src.height >> 1,
    d = src.data,
    out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * 2 * src.width + x * 2;
      out[y * w + x] = (d[i]! + d[i + 1]! + d[i + src.width]! + d[i + src.width + 1]!) >> 2;
    }
  return { width: w, height: h, data: out };
}

/** Reads the picture with the lines of interest always running along x. */
interface View {
  along: number;
  across: number;
  index: (a: number, c: number) => number;
}
const viewOf = (w: number, h: number, upright: boolean): View =>
  upright ? { along: h, across: w, index: (a, c) => a * w + c } : { along: w, across: h, index: (a, c) => c * w + a };

interface Chain {
  strip: number[];
  pos: number[];
  last: number;
  slope: number;
}

/**
 * Follows every long, gently bending line that runs right across the picture.
 *
 * The picture is cut into narrow strips. In each strip a low percentile along the line's direction
 * keeps what is there all the way (printing) and ignores what only crosses it (drawing).
 */
function longLines(ink: Gray, unit: number, upright: boolean): { chains: Chain[]; strips: number; width: number } {
  const v = viewOf(ink.width, ink.height, upright),
    d = ink.data;
  const width = Math.max(16, Math.round(36 * unit)),
    strips = Math.floor(v.along / width);
  const samples = 16;
  const SLOPES = 41,
    slopeOf = (k: number) => (k - (SLOPES - 1) / 2) * 0.0125;
  const profile = (s: number, slope: number, q: number): Float32Array => {
    const out = new Float32Array(v.across),
      a0 = s * width,
      vals = new Uint8Array(samples);
    for (let c = 0; c < v.across; c++) {
      let sum = 0;
      for (let k = 0; k < samples; k++) {
        const a = (a0 + ((k + 0.5) * width) / samples) | 0;
        const cc = Math.round(c + slope * (a - a0 - width / 2));
        const x = cc >= 0 && cc < v.across ? d[v.index(a, cc)]! : 0;
        if (q < 0) sum += x;
        else vals[k] = x;
      }
      if (q < 0) out[c] = sum / samples;
      else out[c] = vals.sort()[Math.floor(q * samples)]!;
    }
    return out;
  };
  // 1. The slope of the lines in each strip: the one that makes its profile most peaked.
  const reach = Math.max(4, Math.round(7 * unit));
  const local: number[] = [];
  for (let s = 0; s < strips; s++) {
    let best = -1,
      slope = 0;
    for (let k = 0; k < SLOPES; k++) {
      const p = profile(s, slopeOf(k), -1);
      let score = 0;
      for (let c = reach; c < v.across - reach; c += 1) {
        const up = p[c]! - Math.max(p[c - reach]!, p[c + reach]!);
        if (up > 3) score += Math.min(up, 60) ** 2;
      }
      if (score > best) {
        best = score;
        slope = slopeOf(k);
      }
    }
    local.push(slope);
  }
  const slopes = local.map((_, s) => median(local.slice(Math.max(0, s - 3), s + 4)));
  // 2. Peaks in each strip, linked from strip to strip.
  const done: Chain[] = [];
  let live: Chain[] = [];
  for (let s = 0; s < strips; s++) {
    const p = profile(s, slopes[s]!, 0.35),
      peaks: number[] = [];
    for (let c = reach; c < v.across - reach; c++) {
      if (p[c]! < 5 || p[c]! < p[c - 1]! || p[c]! <= p[c + 1]!) continue;
      if (p[c]! - Math.max(p[c - reach]!, p[c + reach]!) < Math.max(4, p[c]! * 0.45)) continue;
      let m = 0,
        n = 0;
      for (let k = -2; k <= 2; k++) {
        m += p[c + k]! * k;
        n += p[c + k]!;
      }
      const at = c + m / n;
      if (!peaks.length || at - peaks[peaks.length - 1]! > reach * 0.7) peaks.push(at);
    }
    const free = new Set(peaks);
    live = live.filter((ch) => {
      const gone = s - ch.strip[ch.strip.length - 1]!,
        want = ch.last + (ch.slope * 0.6 + slopes[s]! * 0.4) * width * gone;
      let hit = -1,
        near = (3.5 + gone) * unit;
      for (const q of free) if (Math.abs(q - want) < near) [hit, near] = [q, Math.abs(q - want)];
      if (hit < 0) {
        if (gone < 5) return true;
        done.push(ch);
        return false;
      }
      free.delete(hit);
      ch.slope = ch.slope * 0.7 + (0.3 * (hit - ch.last)) / (width * gone);
      ch.last = hit;
      ch.strip.push(s);
      ch.pos.push(hit);
      return true;
    });
    for (const q of free) live.push({ strip: [s], pos: [q], last: q, slope: slopes[s]! });
  }
  return { chains: [...done, ...live], strips, width };
}

const spanOf = (c: Chain) => c.strip[c.strip.length - 1]! - c.strip[0]! + 1;
const middle = (c: Chain, strips: number) => {
  // Where the chain would be at the middle of the picture, so that chains can be put in order.
  const n = c.strip.length,
    i = c.strip.reduce((b, s, k) => (Math.abs(s - strips / 2) < Math.abs(c.strip[b]! - strips / 2) ? k : b), 0);
  const slope = n > 1 ? (c.pos[n - 1]! - c.pos[0]!) / Math.max(1, c.strip[n - 1]! - c.strip[0]!) : 0;
  return c.pos[i]! + slope * (strips / 2 - c.strip[i]!);
};

const spacing = (list: Chain[], strips: number): number => {
  const at = list.map((c) => middle(c, strips)).sort((a, b) => a - b);
  return median(at.slice(1).map((q, i) => q - at[i]!));
};

/** Picks the chains that repeat at an even distance, as printing does and drawings do not. */
function evenlySpaced(chains: Chain[], strips: number, unit: number, need: number): Chain[] {
  let list = chains.map((c) => ({ c, m: middle(c, strips) })).sort((a, b) => a.m - b.m);
  for (;;) {
    if (list.length < need) return [];
    const gaps = list.slice(1).map((q, i) => q.m - list[i]!.m);
    const usual = median(gaps);
    // A line squeezed between two regular neighbours was drawn, not printed.
    let worst = -1,
      by = 0.3;
    for (let i = 0; i < list.length; i++) {
      const l = i ? gaps[i - 1]! : Infinity,
        r = i < gaps.length ? gaps[i]! : Infinity,
        near = Math.min(l, r);
      const miss = near < usual ? 1 - near / usual : 0;
      if (miss > by) {
        // Of a close pair, the one whose other side is also off is the stranger.
        const other = Math.max(l === Infinity ? 0 : Math.abs(l / usual - 1), r === Infinity ? 0 : Math.abs(r / usual - 1));
        by = miss + other * 0.01;
        worst = i;
      }
    }
    if (worst >= 0) {
      list = list.filter((_, i) => i !== worst);
      continue;
    }
    if (usual < 10 * unit) return [];
    const regular = gaps.filter((g) => Math.abs(g / usual - Math.max(1, Math.round(g / usual))) < 0.25).length;
    return regular >= gaps.length * 0.7 ? list.map((q) => q.c) : [];
  }
}

/** How much the distance changes from one line to the next, as a share of it. Printing keeps its step; a hand does not. */
function unevenness(family: Chain[], strips: number): number {
  const at = family.map((c) => middle(c, strips)).sort((a, b) => a - b),
    usual = spacing(family, strips);
  const step = at.slice(1).map((q, i) => (q - at[i]!) / Math.max(1, Math.round((q - at[i]!) / usual)));
  return median(step.slice(1).map((q, i) => Math.abs(q - step[i]!))) / usual;
}

/** The share of a track's length, inside the picture, along which there really is a line. */
function presence(ink: Gray, at: Float32Array, unit: number, upright: boolean): number {
  const v = viewOf(ink.width, ink.height, upright),
    side = Math.max(4, Math.round(6 * unit));
  let hit = 0,
    n = 0;
  for (let s = 0; s < at.length; s += 2) {
    const c = Math.round(at[s]!),
      a = Math.min(v.along - 1, s * STEP);
    if (c < side || c >= v.across - side) continue;
    n++;
    const d = ink.data[v.index(a, c)]!;
    if (d - Math.max(ink.data[v.index(a, c - side)]!, ink.data[v.index(a, c + side)]!) > 5) hit++;
  }
  return n < at.length * 0.12 ? 0 : hit / n;
}

/** Fills holes in a family of rules, and continues it to the edges of the picture, wherever the ink agrees. */
function completeFamily(ink: Gray, family: Float32Array[], unit: number, upright: boolean): Float32Array[] {
  if (family.length < 3) return family;
  const v = viewOf(ink.width, ink.height, upright),
    n = family[0]!.length,
    mid = n >> 1;
  const list = [...family].sort((a, b) => a[mid]! - b[mid]!);
  const usual = median(list.slice(1).map((q, i) => q[mid]! - list[i]![mid]!));
  const tryAt = (guess: Float32Array) => {
    const t = centre(ink, centre(ink, guess, 6 * unit, unit, v), 3 * unit, unit, v);
    return presence(ink, t, unit, upright) > 0.4 ? t : null;
  };
  // Neighbours bend together. A track that strays from them was led off by the drawing; try again from theirs.
  for (let i = 0; i < list.length; i++) {
    const [a, b, f] = i === 0 ? [list[1]!, list[2]!, 2] : i === list.length - 1 ? [list[i - 1]!, list[i - 2]!, 2] : [list[i - 1]!, list[i + 1]!, 0.5];
    if (Math.abs(Math.abs(a[mid]! - b[mid]!) - usual * (f === 2 ? 1 : 2)) > usual * 0.4) continue;
    const guess = a.map((x, s) => (f === 2 ? 2 * x - b[s]! : (x + b[s]!) / 2)),
      t = list[i]!;
    if (!guess.some((x, s) => s % 8 === 0 && Math.abs(x - t[s]!) > 6 * unit)) continue;
    const again = tryAt(guess);
    if (again && presence(ink, again, unit, upright) >= presence(ink, t, unit, upright)) list[i] = again;
  }
  const out = [list[0]!];
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1]!,
      b = list[i]!,
      parts = Math.round((b[mid]! - a[mid]!) / usual);
    for (let k = 1; k < parts && parts < 8; k++) {
      const t = tryAt(a.map((x, s) => x + ((b[s]! - x) * k) / parts));
      if (t) out.push(t);
    }
    out.push(b);
  }
  for (const end of [-1, 1])
    for (let guard = 0; guard < 60; guard++) {
      const [a, b] = end < 0 ? [out[0]!, out[1]!] : [out[out.length - 1]!, out[out.length - 2]!];
      const t = tryAt(a.map((x, s) => 2 * x - b[s]!));
      if (!t) break;
      if (end < 0) out.unshift(t);
      else out.push(t);
    }
  return out;
}

/** Looks for printed rules, squares and margins. `sure` asks for the strong evidence that automatic removal needs. */
export function findPrintedLines(ink: Gray, channels: InkChannels, unit: number, sure: boolean): PrintedLines | null {
  const { width: w, height: h } = ink;
  // Long lines are just as plain in a smaller copy, and four times quicker to follow.
  const half = unit > 0.9 ? halve(ink) : null;
  const seen = [false, true].map((upright) => {
    if (!half) return { upright, ...longLines(ink, unit, upright) };
    const r = longLines(half, unit / 2, upright);
    return { ...r, upright, width: r.width * 2, chains: r.chains.map((c) => ({ ...c, pos: c.pos.map((q) => q * 2 + 0.5) })) };
  });
  const long = (k: number, share: number) => seen[k]!.chains.filter((c) => spanOf(c) >= seen[k]!.strips * share && c.strip.length >= spanOf(c) * 0.55);
  const families = [0, 1].map((k) => evenlySpaced(long(k, sure ? 0.55 : 0.4), seen[k]!.strips, unit, sure ? 5 : 3));
  // A few lines ruled by hand, as in a table or a form, are part of the drawing. Printing gives itself away by its even
  // step, by its number of lines, or by matching squares the other way.
  if (sure)
    for (const k of [0, 1]) {
      const f = families[k]!,
        other = families[1 - k]!;
      if (!f.length || unevenness(f, seen[k]!.strips) <= (f.length < 10 ? 0.07 : 0.16)) continue;
      const square = other.length >= 10 && Math.abs(spacing(f, seen[k]!.strips) / spacing(other, seen[1 - k]!.strips) - 1) < 0.25;
      if (!square) families[k] = [];
    }
  if (!families[0]!.length && !families[1]!.length) return null;
  // Squares are as wide as they are high, so one set of lines says what the other should be like, however much of it
  // the drawing hides.
  for (const k of [0, 1]) {
    const have = families[1 - k]!;
    if (families[k]!.length || have.length < 5) continue;
    const side = spacing(have, seen[1 - k]!.strips);
    for (const share of [0.4, 0.25]) {
      const guess = evenlySpaced(long(k, share), seen[k]!.strips, unit, 4);
      if (guess.length && Math.abs(spacing(guess, seen[k]!.strips) / side - 1) < 0.25) {
        families[k] = guess;
        break;
      }
    }
  }
  const lines: PrintedLine[] = [];
  families.forEach((f, k) => {
    // Beside a set of rules, one or two lines right down the page the other way are margins.
    let use = f;
    if (!f.length) {
      const margins = long(k, 0.8);
      use = margins.length <= 3 ? margins : [];
    }
    const tracks = use.map((c) => settle(ink, c, seen[k]!.width, unit, k === 1));
    for (const at of f.length ? completeFamily(ink, tracks, unit, k === 1) : tracks) lines.push({ upright: k === 1, at });
  });
  // The printing ink: what is taken away along the main family, away from anything drawn over it.
  const main = families[0]!.length >= families[1]!.length ? false : true;
  const taken: number[][] = [[], [], []];
  for (const l of lines)
    if (l.upright === main) {
      const v = viewOf(w, h, l.upright);
      for (let s = 0; s < l.at.length; s += 5) {
        const c = Math.round(l.at[s]!);
        if (c >= 0 && c < v.across) channels.planes.forEach((p, k) => taken[k]!.push(p[v.index(s * STEP, c)]!));
      }
    }
  return { lines, color: taken.map((t) => median(t)) as Rgb };
}

/** Turns strip positions into an exact track, following the ink to a fraction of a pixel. */
function settle(ink: Gray, c: Chain, width: number, unit: number, upright: boolean): Float32Array {
  const v = viewOf(ink.width, ink.height, upright),
    n = Math.ceil(v.along / STEP),
    rough = new Float32Array(n).fill(NaN);
  const first = c.strip[0]!,
    last = c.strip[c.strip.length - 1]!;
  const slopeAt = (i: number) => {
    const j = Math.min(c.pos.length - 1, i + 3);
    return j > i ? (c.pos[j]! - c.pos[i]!) / ((c.strip[j]! - c.strip[i]!) * width) : 0;
  };
  const head = slopeAt(0),
    k0 = Math.max(0, c.pos.length - 4),
    tail = slopeAt(k0);
  for (let s = 0, i = 0; s < n; s++) {
    const a = s * STEP,
      t = a / width - 0.5;
    while (i + 1 < c.strip.length && c.strip[i + 1]! <= t) i++;
    if (t <= first) rough[s] = c.pos[0]! + head * (t - first) * width;
    else if (t >= last) rough[s] = c.pos[c.pos.length - 1]! + tail * (t - last) * width;
    else {
      const f = (t - c.strip[i]!) / (c.strip[i + 1]! - c.strip[i]!);
      rough[s] = c.pos[i]! + (c.pos[i + 1]! - c.pos[i]!) * f;
    }
  }
  return centre(ink, rough, 3 * unit, unit, v);
}

/** Moves a track onto the middle of the ink near it; the median over a run ignores whatever crosses. */
function centre(ink: Gray, rough: Float32Array, reach: number, unit: number, v: View): Float32Array {
  const n = rough.length,
    r = Math.max(2, Math.round(reach)),
    raw = new Float32Array(n);
  for (let s = 0; s < n; s++) {
    let m = 0,
      sum = 0;
    const y = rough[s]!,
      a = Math.min(v.along - 1, s * STEP);
    for (let k = -r; k <= r; k++) {
      const q = Math.round(y) + k;
      if (q < 0 || q >= v.across) continue;
      const x = Math.max(0, ink.data[v.index(a, q)]! - 6);
      m += x * (q - y);
      sum += x;
    }
    raw[s] = sum > 20 ? clamp(m / sum, -r, r) : 0;
  }
  const win = Math.max(4, Math.round((22 * unit) / STEP));
  const shift = Float32Array.from(raw, (_, s) => median(raw.subarray(Math.max(0, s - win), s + win + 1)));
  return rough.map((y, s) => {
    let sum = 0,
      k = 0;
    for (let q = Math.max(0, s - win); q <= Math.min(n - 1, s + win); q++, k++) sum += shift[q]!;
    return y + sum / k;
  });
}

/** Median over a window that slides along `row`, read at every `every`-th place. */
function slidingMedian(row: Uint8Array, half: number, every: number): Float32Array {
  const n = row.length,
    out = new Float32Array(Math.ceil(n / every)),
    bins = new Uint16Array(256);
  let from = 0,
    to = 0;
  for (let k = 0; k < out.length; k++) {
    const s = k * every,
      a = Math.max(0, s - half),
      b = Math.min(n, s + half + 1);
    while (to < b) bins[row[to++]!]!++;
    while (from < a) bins[row[from++]!]!--;
    let need = (b - a) / 2,
      v = 0;
    while ((need -= bins[v]!) > 0) v++;
    out[k] = v;
  }
  return out;
}

/**
 * How strong the printing is along one line, judged by its neighbours. A pen that follows a printed line for a long way
 * looks like strong printing there, but the lines beside it tell the difference. Null where there are too few to ask.
 */
function alongside(ink: InkChannels, lines: PrintedLine[], of: PrintedLine, every: number): Float32Array[] | null {
  const mid = of.at.length >> 1,
    near = lines
      .filter((q) => q.upright === of.upright && q !== of)
      .sort((a, b) => Math.abs(a.at[mid]! - of.at[mid]!) - Math.abs(b.at[mid]! - of.at[mid]!))
      .slice(0, 12);
  if (near.length < 4) return null;
  const v = viewOf(ink.width, ink.height, of.upright),
    n = of.at.length;
  return ink.planes.map((p) => {
    const rows = near.map((q) => {
      // The strongest of three places across, as the track can be a pixel out.
      const row = Uint8Array.from({ length: n }, (_, s) => {
        const c = Math.round(q.at[s]!),
          a = Math.min(v.along - 1, s * STEP);
        let most = 0;
        for (let k = -1; k <= 1; k++) if (c + k >= 0 && c + k < v.across) most = Math.max(most, p[v.index(a, c + k)]!);
        return most;
      });
      return slidingMedian(row, 60, every);
    });
    return Float32Array.from({ length: rows[0]!.length }, (_, k) => median(rows.map((r) => r[k]!)));
  });
}

/**
 * Takes the printed lines out of the picture and leaves whatever was drawn over them.
 *
 * Inks laid over each other each take their share of the light, so the printing can be divided out:
 * its usual strength is measured along the line, a little at a time, and only what goes beyond it
 * stays. A stroke that enters on one side and leaves on the other is then carried across. Returns
 * a mask of the pixels that were changed.
 */
export function removePrintedLines(ink: InkChannels, printed: PrintedLines, unit: number): Uint8Array {
  const touched = new Uint8Array(ink.width * ink.height);
  const R = Math.max(3, Math.ceil(5.5 * unit)),
    size = 2 * R + 1,
    every = 6;
  const typical = printed.lines.map((l) => alongside(ink, printed.lines, l, every));
  for (const [index, l] of printed.lines.entries()) {
    const v = viewOf(ink.width, ink.height, l.upright),
      n = l.at.length;
    const trackAt = (a: number) => {
      const f = a / STEP,
        i = Math.min(n - 1, Math.floor(f)),
        j = Math.min(n - 1, i + 1);
      return l.at[i]! + (l.at[j]! - l.at[i]!) * (f - i);
    };
    const read = (p: Uint8Array, a: number, c: number) => {
      const i = Math.floor(c),
        f = c - i;
      if (i < 0 || i + 1 >= v.across || a < 0 || a >= v.along) return 0;
      return p[v.index(a, i)]! * (1 - f) + p[v.index(a, i + 1)]! * f;
    };
    const near = Math.max(6, Math.round((45 * unit) / STEP));
    // The printing's strength at each distance from its middle, near here and over a longer stretch.
    const limit = typical[index];
    const usual = ink.planes.map((p, plane) =>
      Array.from({ length: size }, (_, o) => {
        const row = Uint8Array.from({ length: n }, (__, s) => read(p, Math.min(v.along - 1, s * STEP), l.at[s]! + o - R));
        const far = slidingMedian(row, near * 5, every);
        return slidingMedian(row, near, every).map((q, k) => Math.min(q, far[k]! * 1.35 + 3, limit ? limit[plane]![k]! * 1.35 + 4 : 255));
      }),
    );
    // How far from its middle the printing reaches.
    const strong = Array.from({ length: size }, (_, o) => Math.max(...usual.map((u) => median(u[o]!))));
    const floor = Math.min(strong[0]!, strong[size - 1]!) + Math.max(3, Math.max(...strong) * 0.12);
    let reach = 1;
    for (let o = 0; o < size; o++) if (strong[o]! > floor) reach = Math.max(reach, Math.abs(o - R));
    const lip = reach + Math.max(1.5, 1.2 * unit);
    ink.planes.forEach((p, plane) => {
      const u = usual[plane]!,
        cells = u[0]!.length;
      const level = (o: number, s: number) => {
        if (o < 0 || o > size - 1) return 0;
        const i = Math.floor(o),
          fo = o - i,
          g = s / every,
          j = Math.min(cells - 1, Math.floor(g)),
          j2 = Math.min(cells - 1, j + 1),
          fg = g - j,
          p0 = u[i]!,
          p1 = u[Math.min(size - 1, i + 1)]!;
        return (p0[j]! * (1 - fg) + p0[j2]! * fg) * (1 - fo) + (p1[j]! * (1 - fg) + p1[j2]! * fg) * fo;
      };
      const before = p.slice();
      // What lies just above and just below the printing, all along it.
      const above = Float32Array.from({ length: v.along }, (_, a) => read(before, a, trackAt(a) - lip)),
        below = Float32Array.from({ length: v.along }, (_, a) => read(before, a, trackAt(a) + lip));
      for (let a = 0; a < v.along; a++) {
        const c0 = trackAt(a),
          s = a / STEP,
          tailA = Math.max(level(R - lip, s), level(0, s)),
          tailB = Math.max(level(R + lip, s), level(size - 1, s));
        for (let c = Math.max(0, Math.ceil(c0 - reach - 1)); c <= Math.min(v.across - 1, c0 + reach + 1); c++) {
          const o = c - c0 + R;
          const paper = Math.min(level(0, s), level(size - 1, s)),
            print = Math.max(level(o - 0.45, s), level(o + 0.45, s)) - paper;
          if (print < 2) continue;
          const i = v.index(a, c);
          let left = ((before[i]! - print) * 255) / (255 - Math.min(230, print)) - print * 0.16;
          // Straight across, at any angle that is not nearly along the printing.
          const up = c - c0 + lip,
            down = lip - (c - c0);
          for (let m = -5; m <= 5; m++) {
            const t = m * 0.45,
              from = above[Math.round(a - t * up)] ?? 0;
            if (from - tailA + paper <= left) continue;
            const to = below[Math.round(a + t * down)] ?? 0;
            const over = Math.min(from - tailA, to - tailB);
            if (over > 4) left = Math.max(left, paper + over);
          }
          p[i] = left > 0 ? left : 0;
          touched[i] = 1;
        }
      }
    });
  }
  return touched;
}

/**
 * Printed rules run from edge to edge, so where they all stop, the page stops. Marks everything past
 * their ends in `off`; sides where the rules reach the edge of the picture are left alone.
 */
export function beyondRules(ink: Gray, printed: PrintedLines, unit: number, off: Uint8Array): void {
  const upright = printed.lines.filter((l) => l.upright).length > printed.lines.length / 2,
    v = viewOf(ink.width, ink.height, upright);
  const lines = printed.lines.filter((l) => l.upright === upright).sort((a, b) => a.at[a.at.length >> 1]! - b.at[b.at.length >> 1]!);
  if (lines.length < 5) return;
  const side = Math.max(4, Math.round(6 * unit)),
    run = Math.max(6, Math.round((40 * unit) / STEP)),
    rim = 14 * unit;
  const ends = lines.map((l) => {
    const n = l.at.length,
      hits = new Int32Array(n + 1);
    for (let s = 0; s < n; s++) {
      const c = Math.round(l.at[s]!),
        a = Math.min(v.along - 1, s * STEP);
      const on = c >= side && c < v.across - side && ink.data[v.index(a, c)]! - Math.max(ink.data[v.index(a, c - side)]!, ink.data[v.index(a, c + side)]!) > 5;
      hits[s + 1] = hits[s]! + (on ? 1 : 0);
    }
    const full = (s: number) => hits[Math.min(n, s + run)]! - hits[s]! >= run * 0.7;
    let from = 0,
      to = n - run;
    while (from < n - run && !full(from)) from++;
    while (to > from && !full(to)) to--;
    return to <= from ? null : { from: from * STEP, to: (to + run) * STEP };
  });
  const smooth = (pick: (e: { from: number; to: number }) => number) =>
    lines.map((_, i) => {
      const near = ends.slice(Math.max(0, i - 2), i + 3).filter((e) => e !== null);
      return near.length ? median(near.map(pick)) : NaN;
    });
  // A page ends for all of its lines at about the same place. Printing that fades from sight stops here for one line and
  // there for the next, and the drawing goes on past it.
  const ragged = (pick: (e: { from: number; to: number }) => number) => {
    const at = ends.flatMap((e) => (e ? [pick(e)] : []));
    return median(at.slice(1).map((x, i) => Math.abs(x - at[i]!))) > 30 * unit;
  };
  for (const [limits, sign, torn] of [
    [smooth((e) => e.from), -1, ragged((e) => e.from)],
    [smooth((e) => e.to), 1, ragged((e) => e.to)],
  ] as const) {
    if (torn) continue;
    const inside = limits.filter((x) => (sign < 0 ? x > rim : x < v.along - rim));
    if (inside.length < limits.length * 0.6) continue;
    for (let c = 0; c < v.across; c++) {
      let i = 0;
      while (i < lines.length - 1 && lines[i + 1]!.at[lines[i + 1]!.at.length >> 1]! <= c) i++;
      const j = Math.min(lines.length - 1, i + 1),
        ca = lines[i]!.at[lines[i]!.at.length >> 1]!,
        cb = lines[j]!.at[lines[j]!.at.length >> 1]!,
        f = j > i ? clamp((c - ca) / (cb - ca), 0, 1) : 0;
      const limit = limits[i]! + (limits[j]! - limits[i]!) * f - sign * 3 * unit;
      if (!Number.isFinite(limit)) continue;
      if (sign < 0) for (let a = 0; a < Math.min(v.along, limit); a++) off[v.index(a, c)] = 1;
      else for (let a = Math.max(0, Math.ceil(limit)); a < v.along; a++) off[v.index(a, c)] = 1;
    }
  }
}
