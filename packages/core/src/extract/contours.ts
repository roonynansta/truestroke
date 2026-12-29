/**
 * Marching squares at a sub-pixel level. Returns closed loops as flat [x, y, ...] lists.
 * Loops around ink run one way and loops around holes the other, so `loopArea` tells them apart.
 */
export function traceContours(field: Uint8Array, w: number, h: number, level: number, allow?: (i: number) => boolean): number[][] {
  // Points live on grid edges: horizontal edge (x,y)-(x+1,y) has id 2i, vertical edge (x,y)-(x,y+1) id 2i+1.
  const W = w + 2;
  const val = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return 0;
    const i = y * w + x;
    return !allow || allow(i) ? field[i]! : 0;
  };
  const next = new Map<number, number>();
  const where = new Map<number, [number, number]>();
  const id = (x: number, y: number, vertical: 0 | 1) => ((y + 1) * W + (x + 1)) * 2 + vertical;
  const cut = (x: number, y: number, vertical: 0 | 1, a: number, b: number) => {
    const k = id(x, y, vertical);
    if (!where.has(k)) {
      const t = (level - a) / (b - a);
      where.set(k, vertical ? [x, y + t] : [x + t, y]);
    }
    return k;
  };
  for (let y = -1; y < h; y++)
    for (let x = -1; x < w; x++) {
      const a = val(x, y),
        b = val(x + 1, y),
        c = val(x + 1, y + 1),
        d = val(x, y + 1);
      const m = (a >= level ? 1 : 0) | (b >= level ? 2 : 0) | (c >= level ? 4 : 0) | (d >= level ? 8 : 0);
      if (m === 0 || m === 15) continue;
      const top = () => cut(x, y, 0, a, b),
        right = () => cut(x + 1, y, 1, b, c);
      const bottom = () => cut(x, y + 1, 0, d, c),
        left = () => cut(x, y, 1, a, d);
      const link = (from: number, to: number) => next.set(from, to);
      switch (m) {
        case 1:
          link(left(), top());
          break;
        case 2:
          link(top(), right());
          break;
        case 3:
          link(left(), right());
          break;
        case 4:
          link(right(), bottom());
          break;
        case 5:
          link(left(), top());
          link(right(), bottom());
          break;
        case 6:
          link(top(), bottom());
          break;
        case 7:
          link(left(), bottom());
          break;
        case 8:
          link(bottom(), left());
          break;
        case 9:
          link(bottom(), top());
          break;
        case 10:
          link(top(), right());
          link(bottom(), left());
          break;
        case 11:
          link(bottom(), right());
          break;
        case 12:
          link(right(), left());
          break;
        case 13:
          link(right(), top());
          break;
        case 14:
          link(top(), left());
          break;
      }
    }
  const loops: number[][] = [];
  while (next.size) {
    const start = next.keys().next().value!;
    const pts: number[] = [];
    let k: number | undefined = start;
    while (k !== undefined && next.has(k)) {
      const p: [number, number] = where.get(k)!;
      pts.push(p[0], p[1]);
      const n: number = next.get(k)!;
      next.delete(k);
      k = n;
    }
    if (pts.length >= 6) loops.push(pts);
  }
  return loops;
}

/** Signed area of a flat [x, y, ...] loop. Positive for loops around ink. */
export function loopArea(p: number[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    a += p[j]! * p[i + 1]! - p[i]! * p[j + 1]!;
  }
  return a / 2;
}

export function pointInLoop(p: number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const yi = p[i + 1]!,
      yj = p[j + 1]!;
    if (yi > y !== yj > y && x < ((p[j]! - p[i]!) * (y - yi)) / (yj - yi) + p[i]!) inside = !inside;
  }
  return inside;
}

/** Groups each outer loop with the holes cut into it. */
export function groupLoops(loops: number[][], minArea: number): number[][][] {
  const info = loops.map((l) => ({ l, a: loopArea(l) }));
  const outer = info.filter((i) => i.a >= minArea).sort((p, q) => p.a - q.a);
  const groups = outer.map((o) => [o.l]);
  for (const hole of info) {
    if (hole.a > -Math.max(2, minArea * 0.25)) continue;
    const home = outer.findIndex((o) => o.a > -hole.a && pointInLoop(o.l, hole.l[0]!, hole.l[1]!));
    if (home >= 0) groups[home]!.push(hole.l);
  }
  return groups;
}
