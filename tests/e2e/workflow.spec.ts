import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { button, download, drag, draw, expect, importPhoto, refine, setSlider, strokeCount, test, trace } from './kit';

/** The whole point of the product, in one go: scenarios 1, 3 to 13, 17 to 23. */
test('photo to refined, edited, saved, reopened and exported drawing', async ({ page }, info) => {
  await importPhoto(page);
  await expect(page.getByText('Found the edges of the page')).toBeVisible();
  const corner = page.getByTestId('corner-0'),
    before = (await corner.boundingBox())!;
  await corner.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  expect((await corner.boundingBox())!.x).toBeGreaterThan(before.x);
  await setSlider(page, 'Clear paper', 65);
  await expect(page.getByRole('radio', { name: 'Corrected page' })).toBeChecked();

  await trace(page);
  const found = Number(/(\d+) lines/.exec((await page.locator('.status').textContent())!)![1]);
  expect(found).toBeGreaterThan(15);

  await refine(page);
  const move = page.locator('dt:has-text("Average move") + dd'),
    low = await move.textContent();
  await setSlider(page, 'Correction strength', 95);
  await expect(move).not.toHaveText(low!);

  await button(page, 'Compare with the original').click();
  const split = page.getByRole('slider', { name: 'Comparison divider' }),
    at = Number(await split.getAttribute('aria-valuenow'));
  await split.focus();
  await page.keyboard.press('ArrowRight');
  expect(Number(await split.getAttribute('aria-valuenow'))).toBeGreaterThan(at);
  await page.getByText('Side by side').click();
  await page.getByText('Movement').click();
  await expect(page.getByText('How far each line moved')).toBeVisible();
  await button(page, 'Close comparison').click();

  await draw(page);
  const total = await strokeCount(page);
  expect(total).toBeGreaterThan(10);
  // Select one stroke by dragging a small box over the tail, then change it.
  await drag(page, [
    [0.6, 0.55],
    [0.72, 0.75],
  ]);
  await expect(page.getByText(/selected$/).first()).toBeVisible();
  await button(page, 'Colour #1f86ad').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('b');
  await drag(page, [
    [0.35, 0.12],
    [0.45, 0.16],
    [0.6, 0.1],
  ]);
  expect(await strokeCount(page)).toBe(total + 1);
  await button(page, /^Undo/).click();
  expect(await strokeCount(page)).toBe(total);
  await button(page, /^Redo/).click();
  expect(await strokeCount(page)).toBe(total + 1);

  await page.keyboard.press('ControlOrMeta+s');
  await expect(button(page, 'Saved in this browser')).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await button(page, 'Open cat-angled').click();
  await expect(page.getByTestId('canvas')).toBeVisible();
  expect(await strokeCount(page)).toBe(total + 1);

  const out = async (format: string) => {
    await button(page, 'Export').click();
    const d = page.getByRole('dialog', { name: 'Export' });
    await d.getByText(format, { exact: true }).click();
    return download(page, () => d.getByRole('button', { name: 'Export', exact: true }).click());
  };
  const png = await out('PNG');
  expect(png.name).toBe('cat-angled.png');
  const image = PNG.sync.read(readFileSync(png.path));
  expect(image.width).toBeGreaterThan(900);
  let ink = 0;
  for (let i = 0; i < image.data.length; i += 4) if (image.data[i]! < 90) ink++;
  expect(ink).toBeGreaterThan(2000);
  const svg = readFileSync((await out('SVG')).path, 'utf8');
  if (info.project.name === 'webkit') {
    // Kept beside the screenshots, as real files the app wrote.
    mkdirSync('test-results/look', { recursive: true });
    writeFileSync('test-results/look/export.svg', svg);
    copyFileSync(png.path, 'test-results/look/export.png');
  }
  expect((svg.match(/<path /g) ?? []).length).toBe(total + 1);
  expect(svg).not.toContain('<image');
  expect(svg).toContain('#1f86ad');
  expect(svg).toContain('inkscape:label="Refined Drawing"');
  // Reopen the SVG in the browser: it must be valid and draw something.
  expect(
    await page.evaluate(async (s) => {
      const i = new Image();
      i.src = URL.createObjectURL(new Blob([s], { type: 'image/svg+xml' }));
      await i.decode();
      return i.naturalWidth;
    }, svg),
  ).toBeGreaterThan(900);
  const file = await out('Project');
  expect(file.name).toBe('cat-angled.truestroke');
  await button(page, 'Home').click();
  await page.locator('#project-input').setInputFiles({ name: 'back.truestroke', mimeType: 'application/zip', buffer: readFileSync(file.path) });
  await expect(page.getByTestId('canvas')).toBeVisible();
  expect(await strokeCount(page)).toBe(total + 1);
});
