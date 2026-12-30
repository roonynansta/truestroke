/** npx tsx scripts/look-templates.ts <out.png> [palettes]: every template on one sheet, to look at without a browser. */
import { writeFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { fromTemplate, PAGE_SIZES, PALETTES, TEMPLATES } from '@truestroke/core';
import { drawPage, fontOf } from './lib/page';

const [out, all] = process.argv.slice(2),
  list = all ? PALETTES.map((palette) => ({ t: TEMPLATES.find((q) => q.id === all)!, palette })) : TEMPLATES.map((t) => ({ t, palette: undefined })),
  W = 480,
  H = 270,
  cols = 3,
  sheet = createCanvas(cols * (W + 12), Math.ceil(list.length / cols) * (H + 12)),
  g = sheet.getContext('2d');
g.fillStyle = '#8a8d92';
g.fillRect(0, 0, sheet.width, sheet.height);
list.forEach(({ t, palette }, i) => {
  const size = PAGE_SIZES.find((s) => s.kind === t.kind)!,
    start = performance.now(),
    d = fromTemplate({ id: t.id, size, ...(palette ? { palette } : {}) }, fontOf),
    c = drawPage(d, Math.min(W / d.width, H / d.height), true);
  g.drawImage(c, (i % cols) * (W + 12) + 6 + (W - c.width) / 2, Math.floor(i / cols) * (H + 12) + 6);
  console.log(t.id, `${(performance.now() - start).toFixed(0)} ms`);
});
writeFileSync(out!, sheet.toBuffer('image/png'));
