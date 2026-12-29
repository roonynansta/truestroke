/** Takes the screenshots that people review by eye. No assertions about looks are made here. */
import type { Page } from '@playwright/test';
import { button, drag, draw, expect, importPhoto, refine, SAMPLE, test, trace } from './kit';

const OUT = 'test-results/look';
async function tour(page: Page, tag: string, all: boolean) {
  const shot = async (n: string) => {
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${OUT}/${tag}-${n}.png` });
  };
  await page.goto('./');
  await expect(page.getByText('Refined strokes')).toBeVisible({ timeout: 30_000 });
  await shot('01-home');
  if (all) {
    await button(page, /New blank drawing/).click();
    await shot('02-new');
    await page.keyboard.press('Escape');
    await button(page, 'Settings').click();
    await shot('03-settings');
    await page.keyboard.press('Escape');
    await button(page, 'Keyboard shortcuts').click();
    await shot('04-shortcuts');
    await page.keyboard.press('Escape');
  }
  await importPhoto(page);
  await page.waitForTimeout(500);
  await shot('05-scan-photo');
  await page.getByText('Corrected page').click();
  await shot('06-scan-page');
  await trace(page);
  await shot('07-lines');
  await refine(page);
  await shot('08-refine');
  if (all) {
    await button(page, 'Compare with the original').click();
    await shot('09-compare-slider');
    await page.getByText('Side by side').click();
    await shot('10-compare-side');
    await page.getByText('Movement').click();
    await shot('11-compare-moved');
    await button(page, 'Close comparison').click();
  }
  await draw(page);
  await page.waitForTimeout(400);
  await shot('12-draw');
  if (all) {
    await drag(page, [
      [0.6, 0.55],
      [0.72, 0.75],
    ]);
    await shot('13-selected');
    await page.keyboard.press('Escape');
    await page.keyboard.press('a');
    const b = (await page.getByTestId('canvas').boundingBox())!;
    await drag(page, [
      [0.5, 0.5],
      [0.5, 0.5],
    ]);
    await page.mouse.move(b.x + 5, b.y + 5);
    await shot('14-points');
    await page.keyboard.press('Escape');
    await button(page, 'Export').click();
    await page.getByText('SVG', { exact: true }).click();
    await shot('15-export');
    await page.keyboard.press('Escape');
  }
  if (!all) {
    const layers = page.getByRole('tab', { name: 'Layers' });
    if (await layers.isVisible()) {
      await layers.click();
      await shot('13-layers');
    }
  }
}
test.describe('desktop dark', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test('look', async ({ page }) => tour(page, 'desktop', true));
});
test.describe('desktop light', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test('look', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('truestroke.settings', '{"theme":"light"}'));
    await tour(page, 'light', true);
  });
});
for (const [n, viewport] of [
  ['tablet', { width: 820, height: 1180 }],
  ['tablet-wide', { width: 1180, height: 820 }],
  ['phone', { width: 390, height: 844 }],
  ['phone-wide', { width: 844, height: 390 }],
] as const)
  test.describe(n, () => {
    test.use({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    test('look', async ({ page }) => tour(page, n, false));
  });
test.describe('home with projects', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test('look', async ({ page }) => {
    for (const s of ['brush-fish', 'leafy-sprig']) {
      await importPhoto(page, SAMPLE(s));
      await trace(page);
      await refine(page);
      await draw(page);
      await page.keyboard.press('ControlOrMeta+s');
      await expect(button(page, 'Saved in this browser')).toBeVisible({ timeout: 15_000 });
      if (s === 'brush-fish') await page.screenshot({ path: `${OUT}/desktop-16-fish.png` });
      await button(page, 'Home').click();
    }
    await expect(page.getByText('Refined strokes')).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: `${OUT}/desktop-17-home-projects.png`, fullPage: true });
  });
});
