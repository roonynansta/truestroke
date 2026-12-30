/** npx tsx scripts/check-pages.ts <truth.json> <small pictures>: does the page found in a photo hold everything people marked on it? */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { Point } from '@truestroke/core';
import { detectPaper, polygonArea } from '@truestroke/core';
import { readPng } from './lib/png';

const [file, dir, show] = process.argv.slice(2) as [string, string, string?];
let found = 0,
  bad = 0;
for (const [f, t] of Object.entries(
  JSON.parse(readFileSync(file, 'utf8')) as Record<string, { w: number; edges: [number, number][][]; nodes: [string, number, number, number, number][] }>,
)) {
  const r = readPng(`${dir}/${basename(f).replace(/\.\w+$/, '')}.png`),
    k = r.width / t.w,
    p = detectPaper(r);
  if (!p) continue;
  found++;
  const pts: Point[] = [
    ...t.edges.flat().map(([x, y]) => ({ x: x * k, y: y * k })),
    ...t.nodes.flatMap(([, x, y, a, b]) => [
      { x: x * k, y: y * k },
      { x: (x + a) * k, y: (y + b) * k },
    ]),
  ];
  const inside = (q: Point) =>
    p.quad.every((a, i) => {
      const b = p.quad[(i + 1) % 4]!;
      return (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x) >= -4;
    });
  const cut = pts.filter((q) => !inside(q)).length / Math.max(1, pts.length);
  if (cut > 0.02) {
    bad++;
    console.log(basename(f), 'cut', cut.toFixed(2), 'share', (polygonArea(p.quad) / (r.width * r.height)).toFixed(2), 'confidence', p.confidence.toFixed(2));
  } else if (show) console.log('  ok', basename(f), 'share', (polygonArea(p.quad) / (r.width * r.height)).toFixed(2), 'confidence', p.confidence.toFixed(2));
}
console.log({ found, bad });
