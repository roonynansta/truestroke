/**
 * Zhang-Suen thinning with a lookup table and an active list, so the cost follows the amount of
 * ink rather than the size of the picture. A last pass removes staircase corners, leaving lines
 * exactly one pixel wide in the 8-connected sense.
 */
const { LUT_A, LUT_B, LUT_STAIR } = buildTables();

function buildTables() {
  const a = new Uint8Array(256),
    b = new Uint8Array(256),
    stair = new Uint8Array(256);
  for (let m = 0; m < 256; m++) {
    // Bits 0..7 are P2..P9: N, NE, E, SE, S, SW, W, NW.
    const p = (i: number) => (m >> i) & 1;
    let n = 0,
      t = 0;
    for (let i = 0; i < 8; i++) {
      n += p(i);
      if (!p(i) && p((i + 1) % 8)) t++;
    }
    if (n >= 2 && n <= 6 && t === 1) {
      if (!(p(0) && p(2) && p(4)) && !(p(2) && p(4) && p(6))) a[m] = 1;
      if (!(p(0) && p(2) && p(6)) && !(p(0) && p(4) && p(6))) b[m] = 1;
    }
    // A corner pixel is redundant when its two neighbours already touch diagonally.
    for (let i = 0; i < 8; i += 2) {
      const far = p((i + 4) % 8) || p((i + 6) % 8) || p((i + 5) % 8);
      if (p(i) && p((i + 2) % 8) && !far) stair[m] = 1;
    }
  }
  return { LUT_A: a, LUT_B: b, LUT_STAIR: stair };
}

export function neighbourBits(s: Uint8Array, i: number, w: number): number {
  return (
    s[i - w]! |
    (s[i - w + 1]! << 1) |
    (s[i + 1]! << 2) |
    (s[i + w + 1]! << 3) |
    (s[i + w]! << 4) |
    (s[i + w - 1]! << 5) |
    (s[i - 1]! << 6) |
    (s[i - w - 1]! << 7)
  );
}

/** Returns a new 0/1 image holding the centre lines of `mask`. The outermost pixel frame is cleared. */
export function skeletonize(mask: Uint8Array, w: number, h: number): Uint8Array {
  const s = mask.slice();
  for (let x = 0; x < w; x++) s[x] = s[(h - 1) * w + x] = 0;
  for (let y = 0; y < h; y++) s[y * w] = s[y * w + w - 1] = 0;
  let count = 0;
  for (let i = 0; i < s.length; i++) count += s[i]!;
  let active = new Int32Array(count);
  let n = 0;
  for (let i = 0; i < s.length; i++) if (s[i]) active[n++] = i;
  const doomed = new Int32Array(count);
  for (let changed = true; changed;) {
    changed = false;
    for (const lut of [LUT_A, LUT_B]) {
      let d = 0;
      for (let k = 0; k < n; k++) {
        const i = active[k]!;
        if (lut[neighbourBits(s, i, w)]) doomed[d++] = i;
      }
      for (let k = 0; k < d; k++) s[doomed[k]!] = 0;
      if (d) {
        changed = true;
        let m = 0;
        for (let k = 0; k < n; k++) {
          const i = active[k]!;
          if (s[i]) active[m++] = i;
        }
        n = m;
      }
    }
  }
  active = active.subarray(0, n);
  for (let k = 0; k < n; k++) {
    const i = active[k]!;
    if (LUT_STAIR[neighbourBits(s, i, w)]) s[i] = 0;
  }
  return s;
}
