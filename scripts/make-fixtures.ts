/** Writes the twelve synthetic test drawings as PNG. Tests render them on the fly; these copies are for looking at and for manual trials. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { DRAWINGS } from './lib/drawings';
import { writePng } from './lib/png';
import { renderDrawing } from './lib/render';

const out = 'tests/fixtures/synthetic';
mkdirSync(out, { recursive: true });
for (const d of DRAWINGS) writePng(`${out}/${d.id}.png`, renderDrawing(d, 700).image);
writeFileSync(
  `${out}/index.json`,
  JSON.stringify(
    DRAWINGS.map((d) => ({ file: `${d.id}.png`, title: d.title, kind: 'synthetic', paper: d.paper })),
    null,
    2,
  ) + '\n',
);
