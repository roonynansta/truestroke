import type { VectorObject } from '../vector/object';
import { createObject, flatOf } from '../vector/object';
import type { Regions } from './regions';

/**
 * Makes the areas of a drawing fit for colouring all at once.
 *
 * A drawing is more than its closed shapes. A cat's body may stay open at the paws, and a pear may be shaded with thirty
 * crossing lines. So shapes that only close when wider gaps are bridged (`wide`) are taken in where nothing else is, and
 * flocks of small touching cells become one area, or part of the large area they lie in.
 */
export function tidyRegions(r: Regions, wide?: Regions | null): Regions {
  const { width: w, height: h } = r,
    label = r.label.slice(),
    size = [...r.size],
    open = new Set(r.open),
    whole = w * h;
  const outside = (id: number) => id === 0 || open.has(id);

  if (wide && wide.width === w && wide.height === h) {
    const free = new Float64Array(wide.size.length),
      total = new Float64Array(wide.size.length);
    for (let i = 0; i < label.length; i++) {
      const q = wide.label[i]!;
      total[q]!++;
      if (outside(label[i]!)) free[q]!++;
    }
    const given = new Map<number, number>();
    for (let q = 1; q < free.length; q++)
      if (!wide.open.has(q) && free[q]! > whole * 0.004 && free[q]! > total[q]! * 0.6) {
        given.set(q, size.length);
        size.push(free[q]!);
      }
    if (given.size)
      for (let i = 0; i < label.length; i++) {
        const to = given.get(wide.label[i]!);
        if (to && outside(label[i]!)) label[i] = to;
      }
  }

  const n = size.length,
    touch = Array.from({ length: n }, () => new Map<number, number>()),
    real = new Float64Array(n);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        a = label[i]!;
      real[a]!++;
      for (const b of [x < w - 1 ? label[i + 1]! : a, y < h - 1 ? label[i + w]! : a])
        if (b !== a) {
          touch[a]!.set(b, (touch[a]!.get(b) ?? 0) + 1);
          touch[b]!.set(a, (touch[b]!.get(a) ?? 0) + 1);
        }
    }
  let painted = 0,
    count = 0;
  for (let id = 1; id < n; id++)
    if (!outside(id) && real[id]) {
      painted += real[id]!;
      count++;
    }
  const small = (id: number) => !outside(id) && real[id]! > 0 && real[id]! < painted * (count > 30 ? 0.04 : 0.02),
    seen = new Uint8Array(n),
    to = Int32Array.from({ length: n }, (_, i) => i);
  for (let id = 1; id < n; id++) {
    if (seen[id] || !small(id)) continue;
    const flock = [id];
    seen[id] = 1;
    for (let i = 0; i < flock.length; i++)
      for (const [q, c] of touch[flock[i]!]!)
        if (!seen[q] && small(q) && c > 2) {
          seen[q] = 1;
          flock.push(q);
        }
    if (flock.length < 5) continue;
    // What the flock as a whole borders on.
    const around = new Map<number, number>();
    let edge = 0;
    for (const a of flock)
      for (const [q, c] of touch[a]!)
        if (!small(q)) {
          around.set(q, (around.get(q) ?? 0) + c);
          edge += c;
        }
    const [host, share] = [...around].filter(([q]) => !outside(q)).sort((a, b) => b[1] - a[1])[0] ?? [0, 0],
      lies = share > edge * 0.35;
    // Shading or veins make many cells; a wheel on a wall has fewer, and keeps its colours.
    if (lies && flock.length < 9) continue;
    const target = lies ? host : flock.reduce((a, b) => (real[b]! > real[a]! ? b : a));
    for (const a of flock)
      if (a !== target) {
        to[a] = target;
        size[target]! += size[a]!;
        size[a] = 0;
      }
  }
  for (let i = 0; i < label.length; i++) label[i] = to[label[i]!]!;
  return { width: w, height: h, label, size, open };
}

/**
 * Lines that run mostly over bare page, such as whiskers or a stem. The edge around the picture should hold them too.
 * `k` turns their pixels into those of the areas.
 */
export function looseLines(r: Regions, lines: VectorObject[], k: number): VectorObject[] {
  return lines.flatMap((o) => {
    if (o.kind !== 'stroke' || !o.visible) return [];
    const paths = o.paths.filter((p) => {
      const f = flatOf(p);
      let out = 0,
        all = 0;
      for (let i = 0; i + 5 < f.length; i += 3) {
        const long = Math.hypot(f[i + 3]! - f[i]!, f[i + 4]! - f[i + 1]!),
          steps = Math.max(1, Math.ceil((long * k) / 4));
        for (let s = 0; s < steps; s++) {
          const x = Math.floor((f[i]! + ((f[i + 3]! - f[i]!) * s) / steps) * k),
            y = Math.floor((f[i + 1]! + ((f[i + 4]! - f[i + 1]!) * s) / steps) * k);
          all++;
          // A line along an area has it on one side; a loose one has bare page all around.
          let bare = true;
          for (const [u, v] of [
            [0, 0],
            [3, 0],
            [-3, 0],
            [0, 3],
            [0, -3],
          ] as const) {
            const a = x + u,
              b = y + v;
            if (a < 0 || b < 0 || a >= r.width || b >= r.height) continue;
            const id = r.label[b * r.width + a]!;
            if (id && !r.open.has(id)) bare = false;
          }
          if (bare) out++;
        }
      }
      return all > 0 && out > all * 0.4;
    });
    return paths.length ? [createObject({ kind: 'stroke', origin: 'fill', color: o.color, paths })] : [];
  });
}
