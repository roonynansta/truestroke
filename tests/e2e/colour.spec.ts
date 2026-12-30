import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { button, download, expect, pick, tap, test, toColour } from './kit';

const pixel = (page: Page, x: number, y: number) =>
  page
    .getByTestId('canvas')
    .evaluate(
      (c, [px, py]) => [
        ...(c as HTMLCanvasElement).getContext('2d')!.getImageData((c as HTMLCanvasElement).width * px!, (c as HTMLCanvasElement).height * py!, 1, 1).data,
      ],
      [x, y],
    );

test('a sketched badge gets colour, light and an export', async ({ page }) => {
  await toColour(page);
  const plain = await pixel(page, 0.5, 0.72);
  await pick(page, 'Lava');
  await tap(page, 470, 400);
  await expect(button(page, /^Undo: Colour area/)).toBeVisible();
  await pick(page, 'Cloth');
  await tap(page, 240, 650);
  await expect(button(page, 'Hide Colour')).toBeVisible();
  await button(page, 'Fill every empty area').click();
  await expect(page.getByText(/Coloured \d+ areas/)).toBeVisible();
  await expect.poll(() => pixel(page, 0.5, 0.72)).not.toEqual(plain);

  // The lamp moves and the shading follows.
  const before = await pixel(page, 0.5, 0.72),
    lamp = page.getByTestId('lamp'),
    at = (await lamp.boundingBox())!;
  await page.mouse.move(at.x + 20, at.y + 20);
  await page.mouse.down();
  await page.mouse.move(at.x + 500, at.y + 480, { steps: 10 });
  await page.mouse.up();
  expect((await lamp.boundingBox())!.x).toBeGreaterThan(at.x + 300);
  await expect.poll(() => pixel(page, 0.5, 0.72)).not.toEqual(before);
  await expect(button(page, /^Undo: Move the light/)).toBeVisible();

  // Pinned under the lines, kept in the project, and in every export.
  await page.keyboard.press('ControlOrMeta+s');
  await expect(button(page, 'Saved in this browser')).toBeVisible({ timeout: 15_000 });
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
