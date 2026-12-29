import type { Hand, Line } from './draw';

/** Original line drawings on a 1000 x 1000 board, made for TrueStroke by DS Studio. */
export interface Drawing {
  id: string;
  title: string;
  lines: Line[];
  width: number;
  dark: number;
  hand: Hand;
  paper: 'pencil' | 'ink';
  /** Pen colour at full strength. Graphite when left out. */
  ink?: [number, number, number];
}

const pencil: Hand = { tremor: 2.2, wave: 34, grain: 0.6, pressure: 1 };
const steady: Hand = { tremor: 1.2, wave: 40, grain: 0, pressure: 0.4 };
const taper = (t: number) => 0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
const swell = (t: number) => 0.3 + 1.7 * Math.sin(Math.PI * t) ** 2;
const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number, n = 14): [number, number][] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / n) * Math.PI) / 180;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  });
const oval = (cx: number, cy: number, rx: number, ry: number): Line => ({ pts: arc(cx, cy, rx, ry, 0, 342, 19), closed: true });

const head: Line[] = [
  // Narrow chin, one fuller cheek, uneven forehead: all deliberate.
  {
    pts: [
      [500, 150],
      [640, 175],
      [742, 270],
      [775, 410],
      [752, 560],
      [668, 700],
      [560, 800],
      [492, 822],
      [420, 790],
      [318, 690],
      [248, 560],
      [226, 420],
      [262, 270],
      [360, 172],
    ],
    closed: true,
  },
];

const face: Line[] = [
  {
    pts: [
      [500, 180],
      [660, 210],
      [770, 330],
      [790, 490],
      [740, 640],
      [640, 760],
      [520, 805],
      [395, 770],
      [280, 660],
      [215, 500],
      [235, 335],
      [340, 215],
    ],
    closed: true,
    width: 1.25,
  },
  oval(385, 470, 48, 66),
  oval(622, 462, 52, 70),
  { ...oval(398, 488, 20, 28), fill: true },
  { ...oval(608, 482, 21, 29), fill: true },
  {
    pts: [
      [318, 372],
      [372, 338],
      [440, 352],
    ],
    width: 1.4,
  },
  {
    pts: [
      [572, 345],
      [640, 326],
      [700, 362],
    ],
    width: 1.4,
  },
  {
    pts: [
      [500, 520],
      [478, 582],
      [512, 596],
    ],
  },
  {
    pts: [
      [388, 655],
      [450, 700],
      [530, 708],
      [612, 664],
    ],
    width: 1.2,
  },
  {
    pts: [
      [470, 704],
      [505, 728],
      [545, 706],
    ],
  },
  {
    pts: [
      [330, 218],
      [300, 130],
      [380, 178],
      [410, 88],
      [470, 165],
      [540, 82],
      [566, 176],
      [650, 120],
      [655, 212],
    ],
    width: 1.2,
  },
];

const cat: Line[] = [
  // Head and ears
  {
    pts: [
      [352, 330],
      [330, 262],
      [318, 160],
      [318, 160],
      [372, 192],
      [418, 236],
    ],
  },
  {
    pts: [
      [418, 236],
      [476, 222],
      [540, 232],
    ],
  },
  {
    pts: [
      [540, 232],
      [584, 184],
      [636, 150],
      [636, 150],
      [640, 246],
      [622, 322],
    ],
  },
  {
    pts: [
      [352, 330],
      [338, 392],
      [366, 452],
      [424, 492],
      [486, 502],
      [552, 488],
      [606, 448],
      [632, 388],
      [622, 322],
    ],
  },
  {
    pts: [
      [344, 200],
      [352, 246],
      [374, 268],
    ],
    dark: 0.7,
  },
  {
    pts: [
      [614, 194],
      [606, 240],
      [584, 262],
    ],
    dark: 0.7,
  },
  // Face
  {
    pts: [
      [388, 362],
      [414, 338],
      [446, 356],
      [420, 378],
      [388, 362],
    ],
  },
  {
    pts: [
      [524, 354],
      [554, 334],
      [586, 356],
      [554, 376],
      [524, 354],
    ],
  },
  { ...oval(418, 358, 8, 16), fill: true },
  { ...oval(554, 355, 8, 16), fill: true },
  {
    pts: [
      [468, 414],
      [486, 408],
      [506, 413],
      [488, 430],
      [468, 414],
    ],
  },
  {
    pts: [
      [488, 430],
      [487, 448],
      [462, 462],
      [440, 450],
    ],
  },
  {
    pts: [
      [487, 448],
      [512, 462],
      [536, 448],
    ],
  },
  {
    pts: [
      [404, 430],
      [330, 418],
      [262, 424],
    ],
    dark: 0.65,
  },
  {
    pts: [
      [406, 444],
      [336, 452],
      [272, 474],
    ],
    dark: 0.65,
  },
  {
    pts: [
      [570, 428],
      [644, 410],
      [712, 412],
    ],
    dark: 0.65,
  },
  {
    pts: [
      [570, 442],
      [642, 446],
      [706, 464],
    ],
    dark: 0.65,
  },
  // Body
  {
    pts: [
      [372, 462],
      [322, 540],
      [292, 640],
      [288, 740],
      [306, 830],
      [330, 872],
    ],
  },
  {
    pts: [
      [600, 456],
      [668, 530],
      [712, 630],
      [722, 740],
      [704, 822],
      [668, 872],
    ],
  },
  {
    pts: [
      [404, 560],
      [396, 660],
      [398, 770],
      [392, 850],
      [372, 884],
      [404, 902],
      [446, 890],
      [452, 840],
      [456, 740],
      [470, 640],
    ],
  },
  {
    pts: [
      [566, 556],
      [566, 660],
      [556, 770],
      [558, 850],
      [576, 886],
      [540, 902],
      [502, 890],
      [496, 840],
      [500, 740],
      [500, 650],
    ],
  },
  {
    pts: [
      [330, 872],
      [350, 888],
      [374, 884],
    ],
  },
  {
    pts: [
      [668, 872],
      [632, 892],
      [576, 886],
    ],
  },
  {
    pts: [
      [704, 822],
      [780, 842],
      [842, 800],
      [852, 720],
      [810, 668],
      [776, 690],
      [792, 736],
      [808, 760],
    ],
  },
  {
    pts: [
      [668, 872],
      [752, 896],
      [848, 866],
      [898, 780],
      [886, 680],
      [822, 624],
      [762, 640],
      [736, 690],
    ],
  },
  {
    pts: [
      [432, 520],
      [448, 548],
      [440, 574],
    ],
    dark: 0.7,
  },
  {
    pts: [
      [482, 526],
      [492, 556],
      [484, 588],
    ],
    dark: 0.7,
  },
  {
    pts: [
      [530, 518],
      [536, 546],
      [526, 572],
    ],
    dark: 0.7,
  },
  {
    pts: [
      [404, 868],
      [406, 896],
    ],
    dark: 0.8,
  },
  {
    pts: [
      [426, 868],
      [428, 894],
    ],
    dark: 0.8,
  },
  {
    pts: [
      [524, 868],
      [522, 896],
    ],
    dark: 0.8,
  },
  {
    pts: [
      [546, 868],
      [546, 896],
    ],
    dark: 0.8,
  },
];

const leaf = (x: number, y: number, a: number, s: number): Line[] => {
  const c = Math.cos(a),
    q = Math.sin(a);
  const m = (u: number, v: number): [number, number] => [x + (u * c - v * q) * s, y + (u * q + v * c) * s];
  return [
    { pts: [m(0, 0), m(40, -34), m(100, -46), m(160, -26), m(204, 6)] },
    { pts: [m(0, 0), m(44, 26), m(104, 36), m(162, 24), m(204, 6)] },
    { pts: [m(0, 0), m(70, -4), m(140, -2), m(190, 5)], dark: 0.8 },
    ...[40, 80, 120].flatMap((u): Line[] => [
      { pts: [m(u, -3), m(u + 18, -18), m(u + 34, -30)], dark: 0.55 },
      { pts: [m(u, -3), m(u + 20, 10), m(u + 36, 22)], dark: 0.55 },
    ]),
  ];
};
const sprig: Line[] = [
  {
    pts: [
      [430, 940],
      [470, 800],
      [486, 650],
      [476, 500],
      [500, 350],
      [548, 210],
      [600, 120],
    ],
    width: 1.3,
  },
  ...leaf(470, 790, -0.5, 1.25),
  ...leaf(484, 660, 3.5, 1.2),
  ...leaf(478, 520, -0.65, 1.15),
  ...leaf(494, 400, 3.75, 1.05),
  ...leaf(530, 260, -0.35, 0.95),
  ...leaf(566, 180, 3.95, 0.8),
  ...leaf(600, 122, -1.1, 0.6),
];

const fish: Line[] = [
  {
    pts: [
      [150, 500],
      [250, 380],
      [400, 310],
      [560, 320],
      [700, 400],
      [790, 480],
    ],
    profile: swell,
    width: 2,
  },
  {
    pts: [
      [150, 500],
      [260, 610],
      [410, 680],
      [570, 670],
      [700, 590],
      [790, 500],
    ],
    profile: swell,
    width: 2,
  },
  {
    pts: [
      [790, 480],
      [860, 400],
      [930, 360],
      [930, 360],
      [900, 490],
      [900, 490],
      [935, 630],
      [935, 630],
      [860, 580],
      [790, 500],
    ],
    closed: true,
    fill: true,
  },
  {
    pts: [
      [430, 312],
      [500, 210],
      [610, 220],
      [610, 220],
      [630, 345],
      [540, 318],
    ],
    closed: true,
    fill: true,
  },
  { ...oval(270, 470, 26, 26), fill: true },
  {
    pts: [
      [370, 350],
      [420, 430],
      [424, 540],
      [380, 640],
    ],
    profile: swell,
    width: 1.4,
  },
  ...[0, 1, 2, 3].flatMap((i): Line[] => [
    { pts: arc(480 + i * 62, 440, 30, 34, -70, 70, 6), profile: taper },
    { pts: arc(500 + i * 62, 540, 30, 34, -70, 70, 6), profile: taper },
  ]),
  {
    pts: [
      [170, 520],
      [210, 534],
      [244, 526],
    ],
    profile: taper,
  },
];

const bracket: Line[] = [
  {
    pts: [
      [200, 300],
      [560, 300],
      [560, 480],
      [800, 480],
      [800, 760],
      [200, 760],
    ],
    closed: true,
    poly: true,
  },
  {
    pts: [
      [200, 300],
      [280, 220],
      [640, 220],
      [560, 300],
    ],
    poly: true,
  },
  {
    pts: [
      [640, 220],
      [640, 400],
      [560, 480],
    ],
    poly: true,
  },
  {
    pts: [
      [640, 400],
      [880, 400],
      [800, 480],
    ],
    poly: true,
  },
  {
    pts: [
      [880, 400],
      [880, 680],
      [800, 760],
    ],
    poly: true,
  },
  oval(380, 530, 90, 90),
  oval(380, 530, 48, 48),
  oval(690, 620, 44, 44),
  {
    pts: [
      [250, 530],
      [510, 530],
    ],
    poly: true,
    dark: 0.6,
    width: 0.6,
  },
  {
    pts: [
      [380, 400],
      [380, 660],
    ],
    poly: true,
    dark: 0.6,
    width: 0.6,
  },
];

const hatch: Line[] = [
  {
    pts: [
      [500, 240],
      [610, 270],
      [660, 380],
      [700, 500],
      [740, 640],
      [690, 770],
      [560, 830],
      [430, 826],
      [310, 760],
      [268, 640],
      [310, 500],
      [350, 380],
      [394, 270],
    ],
    closed: true,
    width: 1.3,
  },
  {
    pts: [
      [500, 240],
      [508, 180],
      [548, 130],
    ],
    width: 1.6,
  },
  {
    pts: [
      [520, 180],
      [600, 130],
      [690, 150],
      [620, 200],
      [520, 180],
    ],
  },
  ...Array.from({ length: 13 }, (_, i): Line => ({
    pts: [
      [470 + i * 19, 800 - i * 4],
      [560 + i * 11, 660 - i * 10],
      [640 + i * 5, 480 + i * 6],
    ],
    dark: 0.7,
    width: 0.7,
    profile: taper,
  })),
  ...Array.from({ length: 9 }, (_, i): Line => ({
    pts: [
      [520 + i * 8, 560 + i * 25],
      [610 + i * 6, 590 + i * 22],
      [690 + i * 3, 640 + i * 15],
    ],
    dark: 0.7,
    width: 0.7,
    profile: taper,
  })),
];

const gapPath: [number, number][] = [
  [200, 300],
  [340, 230],
  [500, 260],
  [660, 330],
  [800, 290],
];
const gaps = (size: number): Line[] => [
  { pts: gapPath, gap: size },
  { pts: arc(500, 620, 190, 170, -80, 280, 24), gap: size },
  {
    pts: [
      [160, 860],
      [400, 850],
      [640, 870],
      [840, 860],
    ],
    gap: size,
  },
];

const curls: Line[] = [
  {
    pts: [
      [160, 640],
      [240, 420],
      [400, 260],
      [540, 290],
      [560, 430],
      [450, 520],
      [360, 450],
      [420, 340],
      [600, 300],
      [780, 380],
      [860, 540],
    ],
    profile: (t) => 0.4 + 2.4 * Math.sin(Math.PI * 3 * t) ** 2,
    width: 2.4,
  },
  {
    pts: [
      [180, 800],
      [360, 730],
      [560, 780],
      [740, 740],
      [860, 780],
    ],
    profile: (t) => 0.4 + 3 * t,
    width: 2,
  },
];

const rough: Line[] = [0, 1, 2].flatMap((k): Line[] => {
  const d = (k - 1) * 9;
  return [
    {
      pts: [
        [240 + d, 700],
        [300, 440 + d],
        [470 + d, 260],
        [660, 300 - d],
        [770 - d, 470],
        [740, 690 + d],
      ],
      dark: 0.75,
    },
    {
      pts: [
        [180, 690 + d],
        [400, 730 - d],
        [620, 716 + d],
        [840, 680],
      ],
      dark: 0.75,
    },
    {
      pts: [
        [330 + d, 300],
        [520, 520 + d],
        [700 + d, 800],
      ],
      dark: 0.75,
    },
  ];
});

export const DRAWINGS: Drawing[] = [
  { id: '01-asymmetric-head', title: 'Asymmetric head', lines: head, width: 4.5, dark: 0.8, hand: pencil, paper: 'pencil' },
  { id: '02-cartoon-face', title: 'Cartoon face', lines: face, width: 5.5, dark: 0.92, hand: steady, paper: 'ink' },
  { id: '03-fine-pencil', title: 'Leafy sprig', lines: sprig, width: 2.4, dark: 0.55, hand: { ...pencil, tremor: 1.3 }, paper: 'pencil' },
  { id: '04-thick-ink', title: 'Brush-ink fish', lines: fish, width: 7, dark: 0.97, hand: steady, paper: 'ink' },
  { id: '05-technical', title: 'Bracket sketch', lines: bracket, width: 3, dark: 0.75, hand: { ...steady, tremor: 0.9 }, paper: 'pencil' },
  { id: '06-crosshatch', title: 'Hatched pear', lines: hatch, width: 3.6, dark: 0.8, hand: steady, paper: 'ink' },
  { id: '07-intentional-gaps', title: 'Intentional gaps', lines: gaps(70), width: 4.5, dark: 0.9, hand: steady, paper: 'ink' },
  { id: '08-accidental-gaps', title: 'Accidental gaps', lines: gaps(11), width: 4.5, dark: 0.9, hand: steady, paper: 'ink' },
  { id: '09-uneven-light', title: 'Cat, uneven light', lines: cat, width: 4.2, dark: 0.72, hand: { ...pencil, tremor: 1.7 }, paper: 'pencil' },
  { id: '10-angled-photo', title: 'Cat, photographed at an angle', lines: cat, width: 4.2, dark: 0.78, hand: { ...pencil, tremor: 1.7 }, paper: 'pencil' },
  { id: '11-variable-width', title: 'Pressure curls', lines: curls, width: 5, dark: 0.95, hand: steady, paper: 'ink' },
  { id: '12-overlapping', title: 'Overlapping passes', lines: rough, width: 4, dark: 0.75, hand: { ...pencil, tremor: 2.6 }, paper: 'pencil' },
];
