import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { accessible, button, download, expect, LOGO, pick, tap, template, test } from './kit';

test('a thumbnail from a template: words, a drawing, paint and a PNG', async ({ page, browserName }) => {
  test.slow(browserName === 'webkit');
  await page.goto('./');
  await button(page, 'Thumbnail or logo template').click();
  await expect(button(page, /^Versus/).locator('canvas')).toBeVisible();
  await accessible(page);
  await page.keyboard.press('Escape');
  await template(page, 'Big words');
  await expect(page.getByText(/large and clear enough/)).toBeVisible();

  // Tapping words opens them for typing.
  await tap(page, 200, 260);
  const words = page.getByRole('textbox', { name: 'Words' });
  await expect(words).toHaveValue('WAIT,');
  await words.fill('I MADE');
  await page.getByRole('radiogroup', { name: 'Lettering' }).locator('label').first().click();
  await expect(button(page, /^Undo: Change text/)).toBeVisible();
  await page.getByTestId('canvas').press('Escape');

  // A drawing goes into its marked place.
  await tap(page, 760, 700);
  await expect(page.getByRole('dialog', { name: 'Put in a drawing' })).toBeVisible();
  await page.locator('#place-input').setInputFiles({ name: 'emblem.png', mimeType: 'image/png', buffer: LOGO() });
  await expect(button(page, 'Hide emblem')).toBeVisible();

  // The bucket repaints the background as a whole.
  await button(page, 'Colour areas').click();
  await pick(page, 'Football pitch');
  await tap(page, 40, 960);
  await expect(button(page, /^Undo: Repaint/)).toBeVisible();
  await accessible(page);

  await page.keyboard.press('ControlOrMeta+e');
  const png = await download(page, () => page.getByRole('dialog').getByRole('button', { name: 'Export', exact: true }).click()),
    d = PNG.sync.read(readFileSync(png.path));
  expect([d.width, d.height]).toEqual([1280, 720]);
  // Grass at the edge, and none of the marks in the corner.
  const at = (x: number, y: number) => [...d.data.subarray((y * d.width + x) * 4, (y * d.width + x) * 4 + 3)] as [number, number, number];
  const [r, g, b] = at(20, 700);
  expect(g).toBeGreaterThan(r);
  expect(g).toBeGreaterThan(b);
  expect(at(1270, 712)).not.toEqual([0, 0, 0]);

  await page.keyboard.press('ControlOrMeta+s');
  await expect(button(page, 'Saved in this browser')).toBeVisible({ timeout: 40_000 });
  await page.reload();
  await page.getByRole('button', { name: /^Open Big words/ }).click();
  await expect(button(page, 'Hide emblem')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('How it looks small')).toBeVisible();
});

test('text on a plain page: outline, depth and a bend', async ({ page }) => {
  await page.goto('./');
  await button(page, /New blank drawing/).click();
  await button(page, 'Create').click();
  await page.keyboard.press('t');
  await tap(page, 500, 400);
  const words = page.getByRole('textbox', { name: 'Words' });
  await expect(words).toBeFocused();
  await page.keyboard.type('Très bien!');
  await expect(words).toHaveValue('Très bien!');
  await page.getByText('Outline', { exact: true }).click();
  await page.getByText('Solid block behind', { exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Depth, px' })).toBeVisible();
  await page.getByText('Letter shape', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Bend, exact value' }).fill('40');
  await page.keyboard.press('Enter');
  await expect(button(page, /^Undo: Change text/)).toBeVisible();
  await accessible(page);
  await page.keyboard.press('ControlOrMeta+e');
  await page.getByText('SVG', { exact: true }).click();
  const svg = await download(page, () => page.getByRole('dialog').getByRole('button', { name: 'Export', exact: true }).click());
  expect(readFileSync(svg.path, 'utf8').match(/stroke-linejoin="round"/g)!.length).toBeGreaterThanOrEqual(3);
});
