/** Runs the engine on every fixture and writes contact sheets: input, prepared, extracted (one colour per stroke), refined. */
import { mkdirSync } from 'node:fs';
import {
  DEFAULT_EXTRACT,
  DEFAULT_GEOMETRY,
  DEFAULT_TONE,
  EXTRACT_MODES,
  correctTone,
  countNodes,
  createRaster,
  detectPaper,
  extractDrawing,
  fitRaster,
  pixelUnit,
  refineDefaultsFor,
  refineDrawing,
  straightenScan,
} from '@truestroke/core';
import type { ExtractMode, Raster } from '@truestroke/core';
import { DRAWINGS } from './lib/drawings';
import { renderDrawing } from './lib/render';
import { drawObjects } from './lib/raster-vector';
import { writePng } from './lib/png';

const MODE: Record<string, Exclude<ExtractMode, 'custom'>> = {
  '02': 'ink',
  '03': 'pencil',
  '04': 'ink',
  '05': 'technical',
  '06': 'ink',
  '07': 'ink',
  '08': 'ink',
  '11': 'ink',
  '12': 'rough',
};
const outDir = process.argv[2] ?? '/tmp/look';
const only = process.argv[3]?.split(',');
const size = Number(process.argv[4] ?? 1000);
mkdirSync(outDir, { recursive: true });
const PAL: [number, number, number][] = [
  [214, 60, 60],
  [40, 120, 210],
  [30, 150, 90],
  [200, 120, 20],
  [140, 70, 190],
  [20, 150, 160],
  [190, 60, 130],
  [100, 110, 30],
];
for (const d of DRAWINGS) {
  if (only && !only.some((o) => d.id.startsWith(o))) continue;
  const r = renderDrawing(d, size);
  const quad = r.quad ? (detectPaper(r.image)?.quad ?? null) : null;
  const page = straightenScan(r.image, { ...DEFAULT_GEOMETRY, quad }, 3000);
  const scan = correctTone(page, DEFAULT_TONE);
  const mode = MODE[d.id.slice(0, 2)] ?? 'pencil';
  const ex = extractDrawing(scan, { ...DEFAULT_EXTRACT, mode, strategy: 'centerline', color: '#111', ...EXTRACT_MODES[mode] });
  const rp = refineDefaultsFor(scan.width, scan.height);
  const re = refineDrawing(ex.objects, ex.gaps, rp, pixelUnit(scan.width, scan.height));
  const tiles = [
    fitRaster(r.image, size),
    scan,
    drawObjects(ex.objects, scan.width, scan.height, undefined, (_, i) => PAL[i % PAL.length]!),
    drawObjects(re.objects, scan.width, scan.height),
  ];
  const w = Math.max(...tiles.map((t) => t.width)),
    h = Math.max(...tiles.map((t) => t.height));
  const sheet = createRaster(w * 4, h, [128, 128, 128, 255]);
  tiles.forEach((t: Raster, k) => {
    for (let y = 0; y < t.height; y++) sheet.data.set(t.data.subarray(y * t.width * 4, (y + 1) * t.width * 4), (y * sheet.width + k * w) * 4);
  });
  writePng(`${outDir}/${d.id}.png`, sheet);
  const m = re.metrics;
  console.log(
    d.id.padEnd(22),
    mode.padEnd(9),
    `lines drawn ${d.lines.length}, strokes ${ex.stats.strokes}, shapes ${ex.stats.shapes}, junctions ${ex.stats.junctions}, gaps joined ${re.gapsJoined}, nodes ${countNodes(ex.objects)}->${countNodes(re.objects)}, thr ${ex.stats.threshold}, w ${ex.stats.medianWidth}`,
    m
      ? `disp ${m.meanDisplacement.toFixed(2)}/${m.maxDisplacement.toFixed(2)} rough ${m.roughness.toFixed(2)} corners ${m.cornersAfter}/${m.cornersBefore}`
      : '',
  );
}
