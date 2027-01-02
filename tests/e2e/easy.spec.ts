import { readFileSync } from 'node:fs';
import { accessible, button, CARD, download, drag, expect, letterL, SAMPLE, SHINY, test } from './kit';

const OUT = 'test-results/look';
/** A usual phone, and a small old one. */
for (const [n, viewport] of [
  ['phone', { width: 360, height: 712 }],
  ['small', { width: 320, height: 568 }],
  ['wide', { width: 780, height: 360 }],
] as const)
  test.describe(`easy view, ${n}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2, easy: true });
    test('from a photo to a coloured picture in three steps', async ({ page }) => {
      test.slow();
      const shot = async (s: string) => {
        await page.waitForTimeout(1200);
        await page.screenshot({ path: `${OUT}/easy-${n}-${s}.png` });
      };
      const inView = async () => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
        // Every button is big enough for a finger, and none is cut off at the side.
        const bad = await page.evaluate(() =>
          [...document.querySelectorAll('.easy button')].flatMap((e) => {
            const b = e.getBoundingClientRect();
            return b.width && (b.height < 28 || b.left < -1 || b.right > innerWidth + 1) && !e.closest('.chips') ? [e.outerHTML.slice(0, 80)] : [];
          }),
        );
        expect(bad).toEqual([]);
      };
      await page.goto('./');
      await page.locator('#photo-input').setInputFiles(SAMPLE('game-badge'));
      await expect(button(page, 'Colour it')).toBeEnabled({ timeout: 60_000 });
      await shot('1-clean');
      await inView();
      await accessible(page);
      await button(page, 'Before').tap();
      await shot('2-before');
      await button(page, 'Before').tap();
      const area = (await page.getByTestId('canvas').boundingBox())!;
      if (n === 'phone') expect(area.height).toBeGreaterThan(viewport.height * 0.45);
      await button(page, 'Colour it').tap();
      await expect(page.getByRole('radio', { name: 'Blaze' })).toHaveAttribute('aria-checked', 'true', { timeout: 60_000 });
      await page.waitForTimeout(4000);
      await shot('3-colour');
      await inView();
      await accessible(page);
      // The middle of the picture is the ribbon with the word on it.
      const b = (await page.getByTestId('canvas').boundingBox())!;
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height * 0.37);
      await expect(page.getByRole('radiogroup', { name: 'Look' })).toBeVisible();
      await shot('4-picked');
      await inView();
      await page.getByRole('radio', { name: 'Green', exact: true }).tap();
      await shot('5-changed');
      await button(page, 'Back to the colour sets').tap();
      if (n === 'phone')
        for (const t of ['Candy', 'Ocean', 'Jungle', 'Royal', 'Castle']) {
          await page.getByRole('radio', { name: t }).tap();
          await expect(page.getByRole('radio', { name: t })).toHaveAttribute('aria-checked', 'true', { timeout: 60_000 });
          await page.waitForTimeout(3500);
          await shot(`6-${t.toLowerCase()}`);
        }
      await button(page, 'Finish it').tap();
      await shot('7-finish');
      await inView();
      await accessible(page);
      const file = await download(page, () => button(page, 'Save picture').tap());
      expect(file.name).toMatch(/\.png$/);
      await page.getByRole('switch', { name: 'Background' }).tap();
      await shot('8-no-background');
    });
  });
test.describe('easy view, shiny logo', () => {
  test.use({ viewport: { width: 360, height: 712 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, easy: true });
  test('keeps its colours, changes one on a tap and is saved large', async ({ page }) => {
    const shot = async (s: string) => {
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${OUT}/easy-shiny-${s}.png` });
    };
    await page.goto('./');
    await page.locator('#photo-input').setInputFiles({ name: 'bolt.png', mimeType: 'image/png', buffer: await SHINY() });
    await expect(button(page, 'Colour it')).toBeEnabled({ timeout: 60_000 });
    await expect(page.getByRole('radio', { name: 'Simple' })).toBeChecked();
    await shot('1-clean');
    await accessible(page);
    await button(page, 'Colour it').tap();
    await expect(button(page, 'Finish it')).toBeEnabled({ timeout: 60_000 });
    await shot('2-colour');
    const b = (await page.getByTestId('canvas').boundingBox())!;
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height * 0.42);
    await expect(page.getByRole('radiogroup', { name: 'Look' })).toBeVisible();
    await page.getByRole('radio', { name: 'Blue', exact: true }).tap();
    await shot('3-blue');
    await button(page, 'Back to the colour sets').tap();
    await button(page, 'Finish it').tap();
    await page.getByRole('switch', { name: 'Background' }).tap();
    await shot('4-finish');
    const file = await download(page, () => button(page, 'Save picture').tap());
    // Width of a PNG: a 240 pixel icon is saved at over 2,000.
    expect(readFileSync(file.path).readUInt32BE(16)).toBeGreaterThan(1900);
  });
});

test.describe('easy view, title card', () => {
  test.use({ viewport: { width: 360, height: 712 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, easy: true });
  test('picks a letter and its word, recolours it and moves it', async ({ page }) => {
    const shot = async (s: string) => {
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${OUT}/easy-card-${s}.png` });
    };
    await page.goto('./');
    await page.locator('#photo-input').setInputFiles(CARD());
    await expect(button(page, 'Colour it')).toBeEnabled({ timeout: 60_000 });
    await shot('1-clean');
    await button(page, 'Colour it').tap();
    await expect(page.getByText(/Tap a letter or any other part/)).toBeVisible({ timeout: 60_000 });
    await shot('2-colour');
    await accessible(page);
    const at = await letterL(page),
      b = (await page.getByTestId('canvas').boundingBox())!;
    await page.touchscreen.tap(b.x + at[0] * b.width, b.y + at[1] * b.height);
    await expect(page.getByText('One letter')).toBeVisible();
    await shot('3-letter');
    await accessible(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.getByText('Word', { exact: true }).tap();
    await expect(page.getByText('One word')).toBeVisible();
    await button(page, 'Colour #2f7dff').tap();
    await expect(button(page, 'Undo: Change colour')).toBeEnabled();
    await shot('4-blue');
    await page.getByText('Letter', { exact: true }).tap();
    // The sheet may have grown, and the picture with it moved.
    await drag(page, [at, [at[0], at[1] - 0.08]]);
    await expect(button(page, 'Undo: Move')).toBeEnabled();
    await shot('5-moved');
    await button(page, 'Let go of it').tap();
    await button(page, 'Finish it').tap();
    await shot('6-finish');
    const file = await download(page, () => button(page, 'Save picture').tap());
    expect(file.name).toBe('card.png');
  });
});
