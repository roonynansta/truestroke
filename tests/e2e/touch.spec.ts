import { button, draw, expect, importPhoto, refine, SAMPLE, test, trace } from './kit';

const SCREENS = {
  tablet: { width: 820, height: 1180 },
  'tablet sideways': { width: 1180, height: 820 },
  phone: { width: 390, height: 844 },
  'phone sideways': { width: 844, height: 390 },
};
for (const [name, viewport] of Object.entries(SCREENS))
  test.describe(name, () => {
    test.use({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    test('the whole flow fits and works by touch', async ({ page }) => {
      await page.goto('./');
      await expect(button(page, 'Take a photo')).toBeVisible();
      const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(await wide()).toBeLessThanOrEqual(0);
      await importPhoto(page, SAMPLE('cat-angled'));
      expect(await wide()).toBeLessThanOrEqual(0);
      await trace(page);
      await refine(page);
      await draw(page);
      expect(await wide()).toBeLessThanOrEqual(0);
      const stage = (await page.getByTestId('canvas').boundingBox())!;
      expect(stage.width * stage.height).toBeGreaterThan(viewport.width * viewport.height * 0.25);
      await button(page, 'Pen').tap();
      const undo = button(page, /^Undo/),
        cdp = await page.context().newCDPSession(page),
        x = stage.x + stage.width * 0.2,
        y = stage.y + stage.height * 0.4;
      const touch = (type: string, pts: [number, number][]) =>
        cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: pts.map(([px, py], id) => ({ x: px, y: py, id })) });
      await touch('touchStart', [[x, y]]);
      for (let i = 1; i <= 8; i++) await touch('touchMove', [[x + i * 8, y + i * 4]]);
      await touch('touchEnd', []);
      await expect(undo).toHaveAttribute('aria-label', 'Undo: Pen stroke');
      await touch('touchStart', [
        [x, y],
        [x + 60, y],
      ]);
      for (let i = 1; i <= 6; i++)
        await touch('touchMove', [
          [x - i * 4, y],
          [x + 60 + i * 8, y],
        ]);
      await touch('touchEnd', []);
      await expect(undo).toHaveAttribute('aria-label', 'Undo: Pen stroke');
      await button(page, 'More').tap();
      await page.getByRole('menuitem', { name: /Export/ }).tap();
      const d = page.getByRole('dialog', { name: 'Export' });
      await expect(d).toBeInViewport({ ratio: 0.98 });
      const small = await page.evaluate(
        () => [...document.querySelectorAll('dialog button')].map((e) => e.getBoundingClientRect()).filter((b) => b.width && b.height < 32).length,
      );
      expect(small).toBe(0);
    });
  });

for (const name of ['phone', 'phone sideways'] as const)
  test.describe(`${name}, a drawing without a photo`, () => {
    test.use({ viewport: SCREENS[name], hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    test('undo, export and the menu stay in the top bar', async ({ page }) => {
      await page.goto('./');
      await button(page, /New blank drawing/).tap();
      await page.getByRole('dialog').getByRole('button', { name: 'Create', exact: true }).tap();
      for (const b of [/^Undo/, 'Export', 'More']) {
        await expect(button(page, b)).toBeInViewport({ ratio: 1 });
        expect((await button(page, b).boundingBox())!.y).toBeLessThan(12);
      }
      await button(page, 'Export').tap();
      await expect(page.getByRole('dialog', { name: 'Export' })).toBeInViewport({ ratio: 0.98 });
    });
  });
