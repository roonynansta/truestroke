import type { Drawing } from './drawings';
import type { Line } from './draw';

/** An invented game badge, sketched with a pen: a volcano on a shield with a name on a ribbon. Some corners are left a little open, as hands do. */
type P = [number, number];
const poly = (...n: number[]): P[] => Array.from({ length: n.length / 2 }, (_, i) => [n[i * 2]!, n[i * 2 + 1]!]);
const line = (pts: P[], more: Partial<Line> = {}): Line => ({ pts, poly: true, ...more });
const soft = (pts: P[], more: Partial<Line> = {}): Line => ({ pts, ...more });
const move = (p: P[], x: number, y: number, k = 1): P[] => p.map(([a, b]) => [a * k + x, b * k + y]);

const shield = (g: number): P[] => [
  [500, 95 + g * 1.05],
  [610, 140 + g],
  [740, 158 + g],
  [858 - g, 150 + g],
  [866 - g, 330],
  [848 - g, 520],
  [780 - g, 690 - g * 0.4],
  [665 - g * 0.6, 820 - g * 0.8],
  [500, 912 - g * 1.2],
  [335 + g * 0.6, 820 - g * 0.8],
  [220 + g, 690 - g * 0.4],
  [152 + g, 520],
  [134 + g, 330],
  [142 + g, 150 + g],
  [260, 158 + g],
  [390, 140 + g],
];
const E = poly(0, 0, 74, 0, 74, 24, 28, 24, 28, 44, 64, 44, 64, 66, 28, 66, 28, 90, 74, 90, 74, 114, 0, 114);
const M = poly(0, 114, 0, 0, 28, 0, 54, 48, 80, 0, 108, 0, 108, 114, 81, 114, 81, 48, 54, 96, 27, 48, 27, 114);
const R = poly(0, 114, 0, 0, 52, 0, 78, 18, 78, 48, 56, 66, 82, 114, 52, 114, 32, 72, 28, 72, 28, 114);
const B = poly(0, 0, 52, 0, 74, 16, 74, 40, 60, 55, 78, 70, 78, 98, 56, 114, 0, 114);
const hole = (x: number, y: number, w: number, h: number) => poly(x, y, x + w, y, x + w, y + h, x, y + h);

const letters: Line[] = [
  line(move(E, 262, 604), { closed: true }),
  line(move(M, 348, 604), { closed: true }),
  line(move(B, 470, 604), { closed: true }),
  line(move(hole(26, 24, 24, 18), 470, 604), { closed: true }),
  line(move(hole(26, 72, 26, 18), 470, 604), { closed: true }),
  line(move(E, 562, 604), { closed: true }),
  line(move(R, 650, 604), { closed: true }),
  line(move(hole(28, 24, 24, 22), 650, 604), { closed: true }),
];
const ribbon: Line[] = [
  soft([
    [92, 612],
    [230, 580],
    [500, 568],
    [770, 580],
    [908, 612],
  ]),
  soft([
    [92, 750],
    [230, 744],
    [500, 738],
    [770, 744],
    [908, 750],
  ]),
  line(poly(92, 612, 92, 748)),
  line(poly(908, 612, 908, 742)),
  // Folded tails.
  line(poly(92, 650, 30, 666, 62, 730, 28, 796, 150, 778, 150, 750)),
  line(poly(908, 650, 970, 666, 938, 730, 972, 796, 850, 778, 850, 750)),
];
/** Only what shows above the ribbon or beside it: a sketch does not draw through. */
const cut = (p: P[], keep: (q: P) => boolean): P[][] => {
  const out: P[][] = [[]];
  for (const q of p) {
    if (keep(q)) out[out.length - 1]!.push(q);
    else if (out[out.length - 1]!.length) out.push([]);
  }
  return out.filter((s) => s.length > 1);
};
const round = (p: P[], n = 14): P[] =>
  p.flatMap((b, i) => {
    const a = p[(i - 1 + p.length) % p.length]!,
      c = p[(i + 1) % p.length]!,
      d = p[(i + 2) % p.length]!;
    return Array.from({ length: n }, (_, k): P => {
      const t = k / n,
        f = (q: 0 | 1) =>
          0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t);
      return [f(0), f(1)];
    });
  });
const outside = ([, y]: P) => y < 584 || y > 744;
const ring = (g: number): Line[] => {
  const p = round(shield(g)),
    from = p.findIndex((q) => !outside(q));
  return cut([...p.slice(from), ...p.slice(0, from)], outside).map((s) => line(s));
};

export const BADGE: Drawing = {
  id: 'badge',
  title: 'Game badge sketch',
  width: 6.5,
  dark: 0.92,
  hand: { tremor: 1.5, wave: 36, grain: 0.12, pressure: 0.4 },
  paper: 'ink',
  ink: [36, 38, 48],
  lines: [
    ...ring(0),
    ...ring(46),
    // The sun behind the mountain.
    soft([
      [592, 352],
      [582, 292],
      [614, 240],
      [668, 226],
      [722, 250],
      [742, 306],
      [728, 362],
      [690, 402],
      [646, 412],
    ]),
    // The volcano, lava running down it, hills in front.
    line(poly(190, 556, 268, 452, 316, 418, 402, 300, 424, 288)),
    line(poly(532, 292, 566, 318, 640, 432, 700, 468, 806, 548)),
    soft([
      [424, 288],
      [452, 306],
      [480, 292],
      [506, 308],
      [532, 292],
    ]),
    soft([
      [440, 304],
      [430, 372],
      [452, 430],
      [424, 486],
    ]),
    soft([
      [508, 306],
      [500, 366],
      [534, 416],
      [520, 452],
      [556, 512],
    ]),
    // Smoke.
    soft([
      [438, 292],
      [404, 270],
      [388, 228],
      [420, 204],
      [434, 176],
      [476, 182],
      [512, 176],
      [530, 210],
      [552, 232],
      [536, 268],
      [520, 296],
    ]),
    soft([
      [186, 560],
      [262, 500],
      [350, 486],
      [430, 492],
      [500, 520],
      [590, 506],
      [690, 502],
      [760, 520],
      [812, 556],
    ]),
    ...ribbon,
    ...letters,
    // Below the ribbon: water and waves, one crossed stone wall.
    soft([
      [262, 790],
      [330, 772],
      [400, 796],
      [470, 774],
      [540, 796],
      [610, 772],
      [680, 794],
      [736, 780],
    ]),
  ],
};
