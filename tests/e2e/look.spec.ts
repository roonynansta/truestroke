/** Takes the screenshots that people review by eye. No assertions about looks are made here. */
import type { Page } from '@playwright/test';
import { button, drag, draw, expect, importPhoto, LOGO, pick, refine, SAMPLE, tap, test, toColour, trace, template } from './kit';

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
  await expect(page.getByText('Straightening the page')).toBeHidden({ timeout: 30_000 });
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
for (const [n, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
] as const)
  test.describe(`logo on ${n}`, () => {
    test.use({ viewport, hasTouch: n === 'phone', isMobile: n === 'phone' });
    test('look', async ({ page }) => {
      const shot = async (s: string) => {
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${OUT}/${n}-logo-${s}.png` });
      };
      await page.goto('./');
      await page.locator('#photo-input').setInputFiles({ name: 'emblem.png', mimeType: 'image/png', buffer: LOGO() });
      await expect(page.getByRole('navigation', { name: 'Steps' })).toBeVisible({ timeout: 20_000 });
      await shot('1-scan');
      await button(page, 'Find the lines').click();
      await expect(button(page, 'Refine these shapes')).toBeEnabled({ timeout: 40_000 });
      await shot('2-lines');
      await page.getByText('Pencil sketch').click();
      await page.getByText('Dark on light').click();
      await expect(page.getByText(/of the page into ink/)).toBeVisible({ timeout: 30_000 });
      await page.locator('.panel-scroll').evaluate((e) => e.scrollTo(0, 0));
      await shot('3-warning');
      await button(page, 'It is a logo or flat art').click();
      await expect(button(page, 'Refine these shapes')).toBeEnabled({ timeout: 40_000 });
      await button(page, 'Refine these shapes').click();
      await expect(page.getByText('What changed')).toBeVisible({ timeout: 20_000 });
      await shot('4-refine');
      await draw(page);
      await shot('5-draw');
      await button(page, 'Select all').click();
      await shot('6-selected');
    });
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
for (const [n, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['tablet', { width: 820, height: 1180 }],
  ['phone', { width: 390, height: 844 }],
  ['phone-wide', { width: 844, height: 390 }],
] as const)
  test.describe(`colour on ${n}`, () => {
    test.use({ viewport, hasTouch: n !== 'desktop', isMobile: n !== 'desktop', deviceScaleFactor: n === 'desktop' ? 1 : 2 });
    test('look', async ({ page }) => {
      const shot = async (s: string) => {
        await page.waitForTimeout(1800);
        await page.screenshot({ path: `${OUT}/${n}-colour-${s}.png` });
      };
      await toColour(page);
      await shot('1-start');
      for (const [m, x, y] of [
        ['Shiny metal', 150, 300],
        ['Night sky', 230, 300],
        ['Round fade', 660, 310],
        ['Stone', 330, 450],
        ['Stone', 620, 480],
        ['Lava', 470, 400],
        ['Grass', 500, 545],
        ['Cloth', 240, 650],
        ['Leather', 75, 700],
        ['Leather', 935, 700],
        ['Brushed metal', 275, 700],
        ['Brushed metal', 360, 700],
        ['Brushed metal', 482, 700],
        ['Brushed metal', 575, 700],
        ['Brushed metal', 662, 700],
        ['Water paint', 470, 240],
      ] as const) {
        await pick(page, m);
        await tap(page, x, y);
      }
      await shot('2-filled');
      await page.getByText('Change', { exact: true }).click();
      await tap(page, 240, 650);
      await page.getByText('Comic', { exact: true }).click();
      await shot('3-change');
    });
  });

for (const [n, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
  ['phone-wide', { width: 844, height: 390 }],
] as const)
  test.describe(`templates on ${n}`, () => {
    test.use({ viewport, hasTouch: n !== 'desktop', isMobile: n !== 'desktop', deviceScaleFactor: n === 'desktop' ? 1 : 2 });
    test('look', async ({ page }) => {
      const shot = async (s: string) => {
        await page.waitForTimeout(1500);
        await page.screenshot({ path: `${OUT}/${n}-template-${s}.png` });
      };
      // A coloured drawing to carry along.
      await toColour(page);
      for (const [m, x, y] of [
        ['Shiny metal', 150, 300],
        ['Night sky', 230, 300],
        ['Lava', 470, 400],
        ['Cloth', 240, 650],
      ] as const) {
        await pick(page, m);
        await tap(page, x, y);
      }
      await button(page, 'Fill every empty area').click();
      await expect(page.getByText(/Coloured \d+ areas/)).toBeVisible({ timeout: 20_000 });
      await button(page, 'More').click();
      await page.getByRole('menuitem', { name: /Put it in a template/ }).click();
      await shot('1-choose');
      await button(page, /^Big number/).click();
      await expect(page.getByText('selected', { exact: false }).first()).toBeVisible({ timeout: 20_000 });
      await shot('2-placed');
      await page.keyboard.press('Escape');
      await shot('3-page');
      await tap(page, 300, 330);
      await shot('4-words');
      await template(page, 'Club badge', 'Logo');
      await shot('5-logo');
      await template(page, 'Burst', 'Game icon');
      await shot('6-icon');
    });
  });
