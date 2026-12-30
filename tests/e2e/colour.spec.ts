import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { button, download, expect, pick, tap, test, toColour } from './kit';

/** Average colour of a patch in the middle of the canvas. */
const patch = (page: Page) =>
  page.getByTestId('canvas').evaluate((e) => {
    const c = e as HTMLCanvasElement,
      d = c.getContext('2d')!.getImageData(c.width * 0.4, c.height * 0.4, c.width * 0.2, c.height * 0.2).data,
      sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k]! += d[i + k]!;
    return sum.map((v) => Math.round((v * 40) / d.length) / 10);
  });

test('a sketched badge gets colour, light and an export', async ({ page, browserName }) => {
  // Without a graphics card WebKit paints several times slower than the others.
  test.slow(browserName === 'webkit');
  await toColour(page);
  const plain = await patch(page);
  await pick(page, 'Lava');
  await tap(page, 470, 400);
  await expect(button(page, /^Undo: Colour area/)).toBeVisible();
  await pick(page, 'Cloth');
  await tap(page, 240, 650);
  await expect(button(page, 'Hide Colour')).toBeVisible();
  await button(page, 'Fill every empty area').click();
  await expect(page.getByText(/Coloured \d+ areas/)).toBeVisible();
  await expect.poll(() => patch(page)).not.toEqual(plain);

  // The lamp moves and the shading follows.
  const before = await patch(page),
    lamp = page.getByTestId('lamp'),
    at = (await lamp.boundingBox())!;
  await page.mouse.move(at.x + 20, at.y + 20);
  await page.mouse.down();
  await page.mouse.move(at.x + 500, at.y + 480, { steps: 10 });
  await page.mouse.up();
  expect((await lamp.boundingBox())!.x).toBeGreaterThan(at.x + 300);
  await expect.poll(() => patch(page)).not.toEqual(before);
  await expect(button(page, /^Undo: Move the light/)).toBeVisible();

  // Pinned under the lines, kept in the project, and in every export.
  await page.keyboard.press('ControlOrMeta+s');
  await expect(button(page, 'Saved in this browser')).toBeVisible({ timeout: 40_000 });
  await page.keyboard.press('ControlOrMeta+e');
  await page.getByText('SVG', { exact: true }).click();
  const svg = await download(page, () => page.getByRole('dialog').getByRole('button', { name: 'Export', exact: true }).click()),
    text = readFileSync(svg.path, 'utf8');
  expect(text.match(/<clipPath/g)!.length).toBeGreaterThan(10);
  expect(text).toContain('data:image/jpeg');
  await page.keyboard.press('ControlOrMeta+e');
  await page.getByText('PDF', { exact: true }).click();
  const pdf = await download(page, () => page.getByRole('dialog').getByRole('button', { name: 'Export', exact: true }).click());
  expect(readFileSync(pdf.path).toString('latin1')).toContain('W* n');
});
