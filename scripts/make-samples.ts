/** Renders the bundled samples as PNG; scripts/samples-to-jpeg.py then compresses them. */
import { mkdirSync } from 'node:fs';
import { DRAWINGS } from './lib/drawings';
import { BADGE } from './lib/badge';
import { writePng } from './lib/png';
import { renderDrawing } from './lib/render';

const out = process.argv[2]!;
mkdirSync(out, { recursive: true });
const PICK: Record<string, string> = { '10': 'cat-angled', '03': 'leafy-sprig', '04': 'brush-fish', '06': 'hatched-pear', '05': 'bracket', '09': 'cat-shadow' };
for (const [id, name] of Object.entries(PICK))
  writePng(
    `${out}/${name}.png`,
    renderDrawing(
      DRAWINGS.find((d) => d.id.startsWith(id))!,
      1500,
    ).image,
  );
writePng(`${out}/game-badge.png`, renderDrawing(BADGE, 1500, 'angled').image);
