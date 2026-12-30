/**
 * npm run templates                          checks every file in templates/ and draws them on one sheet
 * npm run templates -- my-template.json      checks one file, wherever it is, and draws it in all six sets of colours
 *
 * The sheet is written to templates-preview.png, which git ignores.
 */
import { writeFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { fromTemplate, PAGE_SIZES, paletteOf, PALETTES } from '@truestroke/core';
import { drawPage, fontOf } from './lib/page';
import { checkTemplateFile, templateFiles } from './lib/templates';

const given = process.argv.slice(2),
  files = given.length ? given : templateFiles(),
  W = 480,
  H = 270,
  cols = 3;
let wrong = 0;
const good = files.flatMap((f) => {
  const { template, problems } = checkTemplateFile(f);
  console.log(`${problems.length ? '✗' : '✓'} ${f.split('/').pop()}`);
  problems.forEach((p) => console.log(`    ${p}`));
  wrong += problems.length ? 1 : 0;
  return template ? (given.length ? PALETTES.map((palette) => ({ template, palette })) : [{ template, palette: paletteOf(template) }]) : [];
});
if (good.length) {
  const sheet = createCanvas(cols * (W + 12), Math.ceil(good.length / cols) * (H + 12)),
    g = sheet.getContext('2d');
  g.fillStyle = '#8a8d92';
  g.fillRect(0, 0, sheet.width, sheet.height);
  good.forEach(({ template, palette }, i) => {
    const size = PAGE_SIZES.find((s) => s.kind === template.kind)!,
      d = fromTemplate({ template, size, palette }, fontOf),
      c = drawPage(d, Math.min(W / d.width, H / d.height), true);
    g.drawImage(c, (i % cols) * (W + 12) + 6 + (W - c.width) / 2, Math.floor(i / cols) * (H + 12) + 6);
  });
  writeFileSync('templates-preview.png', sheet.toBuffer('image/png'));
  console.log('Drawn on templates-preview.png');
}
process.exitCode = wrong ? 1 : 0;
