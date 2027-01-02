import {
  accessible,
  blank,
  button,
  CARD,
  download,
  drag,
  draw,
  expect,
  importPhoto,
  letterL,
  LOGO,
  refine,
  SAMPLE,
  SHINY,
  strokeCount,
  test,
  trace,
} from './kit';

test('home screen offers every way to start', async ({ page }) => {
  await page.goto('./');
  for (const n of [/Import a drawing/, /New blank drawing/, /Open project file/, 'Settings', 'Keyboard shortcuts']) await expect(button(page, n)).toBeVisible();
  await expect(page.getByText('by DS Studio')).toBeVisible();
  await expect(page.getByText('Refined strokes')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/This is a sample, not your work/)).toBeVisible();
});

test('blank drawing: every tool leaves a mark, and shortcuts switch tools', async ({ page }) => {
  await blank(page);
  const tools: [string, string, [number, number][]][] = [
    [
      'n',
      'Pencil',
      [
        [0.3, 0.2],
        [0.5, 0.3],
      ],
    ],
    [
      'p',
      'Pen',
      [
        [0.3, 0.3],
        [0.5, 0.4],
      ],
    ],
    [
      'b',
      'Brush',
      [
        [0.3, 0.4],
        [0.5, 0.5],
      ],
    ],
    [
      'l',
      'Line',
      [
        [0.3, 0.5],
        [0.5, 0.6],
      ],
    ],
    [
      'r',
      'Rectangle',
      [
        [0.6, 0.2],
        [0.7, 0.3],
      ],
    ],
    [
      'o',
      'Ellipse',
      [
        [0.6, 0.4],
        [0.7, 0.5],
      ],
    ],
  ];
  for (const [i, [k, name, pts]] of tools.entries()) {
    await page.keyboard.press(k);
    await expect(button(page, name)).toHaveAttribute('aria-pressed', 'true');
    await drag(page, pts);
    expect(await strokeCount(page)).toBe(i + 1);
  }
  await page.keyboard.press('ControlOrMeta+a');
  await expect(page.locator('.status')).toContainText('6 selected');
  await page.keyboard.press('ControlOrMeta+d');
  await page.keyboard.press('Escape');
  expect(await strokeCount(page)).toBe(12);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await strokeCount(page)).toBe(6);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  expect(await strokeCount(page)).toBe(12);
});

test('layers: create, rename, hide, reorder, delete', async ({ page }) => {
  await blank(page);
  await button(page, 'Add layer').click();
  await page.getByRole('menuitem', { name: 'Stroke layer' }).click();
  await button(page, 'Layer 2').dblclick();
  await page.getByLabel('Layer name').fill('Inks');
  await page.keyboard.press('Enter');
  await expect(button(page, 'Inks')).toBeVisible();
  await page.keyboard.press('p');
  await drag(page, [
    [0.4, 0.4],
    [0.6, 0.5],
  ]);
  expect(await strokeCount(page)).toBe(1);
  await button(page, 'Hide Inks').click();
  expect(await strokeCount(page)).toBe(0);
  await button(page, 'Show Inks').click();
  await page.locator('.layer', { hasText: 'Inks' }).dragTo(page.locator('.layer', { hasText: 'Layer 1' }));
  await expect(page.locator('.layer').last()).toContainText('Inks');
  await button(page, 'Layer actions').click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(button(page, 'Inks')).toHaveCount(0);
});

test('the original photograph stays protected', async ({ page }) => {
  await importPhoto(page, SAMPLE('hatched-pear'));
  await trace(page);
  await refine(page);
  await draw(page);
  await button(page, 'Original Photograph').click();
  await button(page, 'Unlock Original Photograph').click();
  await expect(page.getByText('stays protected')).toBeVisible();
  await button(page, 'Layer actions').click();
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeDisabled();
});

test('modes change the result and a running job can be stopped', async ({ page }) => {
  await importPhoto(page, SAMPLE('bracket'));
  await trace(page);
  const text = () => page.locator('.status').textContent(),
    first = await text();
  await page.getByText('Fine line art').click();
  await expect.poll(text, { timeout: 30_000 }).not.toBe(first);
  await page.getByText('Rough concept').click();
  const stop = button(page, 'Stop');
  await stop.click({ timeout: 10_000 });
  await expect(page.getByText('Stopped. Nothing was changed.')).toBeVisible();
  await button(page, 'Trace again').click();
  await expect(button(page, 'Refine these lines')).toBeEnabled({ timeout: 30_000 });
});

test('broken, unsupported and empty files get a plain explanation', async ({ page }) => {
  await page.goto('./');
  const input = page.locator('#photo-input'),
    project = page.locator('#project-input');
  await input.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
  await expect(page.getByText(/could not be read/)).toBeVisible();
  await input.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByText(/opens PNG, JPEG, WebP and BMP/)).toBeVisible();
  await project.setInputFiles({ name: 'bad.truestroke', mimeType: 'application/zip', buffer: Buffer.from('junk') });
  await expect(page.getByText('This is not a TrueStroke project file.')).toBeVisible();
  await expect(button(page, /Import a drawing/)).toBeVisible();
});

test('a shiny logo becomes an outline and one colour, and can be saved large', async ({ page }) => {
  const shot = (s: string) => page.screenshot({ path: `test-results/look/desktop-shiny-${s}.png` });
  await page.goto('./');
  await page.locator('#photo-input').setInputFiles({ name: 'bolt.png', mimeType: 'image/png', buffer: await SHINY() });
  await expect(page.getByText(/looks like a shiny logo/)).toBeVisible({ timeout: 20_000 });
  await button(page, 'Find the lines').click();
  await expect(page.locator('.status')).toContainText('2 shapes', { timeout: 30_000 });
  await expect(page.getByRole('radio', { name: 'Simple' })).toBeChecked();
  await shot('1-simple');
  await page.getByText('All shades', { exact: true }).click();
  await expect(page.locator('.status')).not.toContainText('px2 shapes', { timeout: 30_000 });
  await shot('2-shades');
  await page.getByText('Pencil sketch').click();
  await expect(page.getByText('This picture has wide areas of colour')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(600);
  await shot('3-stopped');
  await button(page, 'It is a logo or flat art').click();
  await page.getByText('Simple', { exact: true }).click();
  await expect(page.locator('.status')).toContainText('2 shapes', { timeout: 30_000 });
  await button(page, 'Refine these shapes').click();
  await expect(page.getByText('nothing to smooth')).toBeVisible({ timeout: 20_000 });
  await shot('4-refine');
  await button(page, 'Colour it').click();
  const b = (await page.getByTestId('canvas').boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height * 0.42);
  await expect(button(page, 'Undo: Repaint')).toBeEnabled({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  await shot('5-repainted');
});

test('a white logo on black becomes shapes, and one tap recolours them all', async ({ page }) => {
  await page.goto('./');
  await page.locator('#photo-input').setInputFiles({ name: 'emblem.png', mimeType: 'image/png', buffer: LOGO() });
  await expect(page.getByText(/looks like a logo/)).toBeVisible({ timeout: 20_000 });
  await button(page, 'Find the lines').click();
  await expect(page.locator('.status')).toContainText('5 shapes', { timeout: 30_000 });
  await expect(page.getByRole('radio', { name: /Logo or flat art/ })).toBeChecked();
  await page.getByText('Pencil sketch').click();
  await expect(page.getByText('Dark on light')).toBeVisible();
  await page.getByText('Dark on light').click();
  await expect(page.getByText(/of the page into ink/)).toBeVisible({ timeout: 30_000 });
  await button(page, 'It is a logo or flat art').click();
  await expect(page.locator('.status')).toContainText('5 shapes', { timeout: 30_000 });
  await button(page, 'Refine these shapes').click();
  await expect(page.getByText('What changed')).toBeVisible({ timeout: 20_000 });
  await draw(page);
  await button(page, 'Select all').click();
  await expect(page.locator('.status')).toContainText('5 selected');
  await button(page, 'Colour #ff8b12').click();
  await expect(button(page, 'Colour #ff8b12')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Select none').click();
  await expect(page.locator('.status')).toContainText('5 strokes');
});

test('a title card comes apart into letters that can be recoloured and moved', async ({ page }) => {
  await page.goto('./');
  await page.locator('#photo-input').setInputFiles(CARD());
  await expect(page.getByText(/looks like a logo/)).toBeVisible({ timeout: 20_000 });
  await button(page, 'Find the lines').click();
  await expect(button(page, 'Refine these shapes')).toBeEnabled({ timeout: 40_000 });
  await button(page, 'Refine these shapes').click();
  await expect(page.getByText('What changed')).toBeVisible({ timeout: 20_000 });
  await draw(page);
  await page.keyboard.press('v');
  await page.waitForTimeout(600);
  const at = await letterL(page);
  await drag(page, [at, at]);
  await expect(page.getByText('One letter')).toBeVisible();
  await page.screenshot({ path: 'test-results/look/card-1-letter.png' });
  await page.getByText('Word', { exact: true }).click();
  await button(page, 'Colour #2f7dff').click();
  await page.getByText('Letter', { exact: true }).click();
  await drag(page, [at, [at[0], at[1] - 0.1]]);
  await expect(button(page, 'Undo: Move')).toBeEnabled();
  await page.screenshot({ path: 'test-results/look/card-2-moved.png' });
  await accessible(page);
});

test('a dropped picture opens', async ({ page }) => {
  await page.goto('./');
  const data = await page.evaluateHandle(async () => {
    const b = await (await fetch('./samples/brush-fish.jpg')).blob(),
      t = new DataTransfer();
    t.items.add(new File([b], 'fish.jpg', { type: 'image/jpeg' }));
    return t;
  });
  await page.dispatchEvent('body', 'dragenter', { dataTransfer: data });
  await expect(page.getByText('Drop your drawing to open it')).toBeVisible();
  await page.dispatchEvent('body', 'drop', { dataTransfer: data });
  await expect(page.getByLabel('Project name')).toHaveValue('fish', { timeout: 20_000 });
});

test('works offline after the first visit', async ({ page, context }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const [k] = await caches.keys();
          return k ? (await (await caches.open(k)).keys()).length : 0;
        }),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(10);
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await page.locator('#photo-input').setInputFiles(SAMPLE('leafy-sprig'));
  await trace(page);
  await refine(page);
  await draw(page);
  expect(await strokeCount(page)).toBeGreaterThan(20);
  await button(page, 'Export').click();
  const d = page.getByRole('dialog', { name: 'Export' });
  expect((await download(page, () => d.getByRole('button', { name: 'Export', exact: true }).click())).name).toMatch(/\.png$/);
  await context.setOffline(false);
});

test('unsaved work comes back after a crash', async ({ page, context }) => {
  await blank(page);
  await page.keyboard.press('p');
  await drag(page, [
    [0.3, 0.3],
    [0.6, 0.5],
  ]);
  await expect(button(page, 'Saved in this browser')).toBeVisible({ timeout: 15_000 });
  const again = await context.newPage();
  await again.goto('./');
  await button(again, 'Open Untitled drawing').click();
  await expect(again.locator('.status')).toContainText('1 stroke');
});

test('dialogs trap focus, close with Escape and return', async ({ page }) => {
  await page.goto('./');
  const s = button(page, 'Settings');
  await s.click();
  const d = page.getByRole('dialog', { name: 'Settings' });
  await expect(d).toBeVisible();
  for (let i = 0; i < 25; i++) await page.keyboard.press('Tab');
  expect(
    await page.evaluate(() => {
      const a = document.activeElement;
      return a === document.body || !!a?.closest('dialog');
    }),
  ).toBe(true);
  await page.keyboard.press('Escape');
  await expect(d).toHaveCount(0);
  await expect(s).toBeFocused();
});

for (const theme of ['Dark', 'Light'])
  test(`passes automated accessibility rules, ${theme.toLowerCase()} theme`, async ({ page }) => {
    await page.goto('./');
    await button(page, 'Settings').click();
    await page.getByText(theme, { exact: true }).click();
    await accessible(page);
    await page.keyboard.press('Escape');
    await accessible(page);
    await page.locator('#photo-input').setInputFiles(SAMPLE('cat-angled'));
    await expect(page.getByRole('navigation', { name: 'Steps' })).toBeVisible({ timeout: 20_000 });
    await accessible(page);
    await trace(page);
    await accessible(page);
    await refine(page);
    await accessible(page);
    await draw(page);
    await accessible(page);
    await button(page, 'Export').click();
    await accessible(page);
  });

test('every control has a name', async ({ page }) => {
  await importPhoto(page);
  await trace(page);
  await refine(page);
  await draw(page);
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll('button, input:not([hidden]), select')]
        .filter((e) => {
          const i = e as HTMLInputElement;
          return !(e.getAttribute('aria-label') || e.textContent?.trim() || i.labels?.length);
        })
        .map((e) => e.outerHTML.slice(0, 120)),
    ),
  ).toEqual([]);
});
