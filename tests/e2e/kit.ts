import { test as base, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { emblem } from '../../scripts/lib/logos';
import { encodePng } from '../../scripts/lib/png';

/** Every test also fails if the page logs an error or asks another server for anything. */
export const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    page.on('pageerror', (e) => problems.push(String(e)));
    page.on('request', (r) => {
      if (/^https?:/.test(r.url()) && !r.url().startsWith('http://localhost:4173')) problems.push(`outside request: ${r.url()}`);
    });
    await use(page);
    expect(problems).toEqual([]);
  },
});
export { expect };

export const SAMPLE = (n: string) => `apps/studio/public/samples/${n}.jpg`;
/** An invented white emblem on black. */
export const LOGO = () => Buffer.from(encodePng(emblem(900, '#000000', { main: '#ffffff', second: '#ffffff' })));
export const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

export async function importPhoto(page: Page, file = SAMPLE('cat-angled')) {
  await page.goto('./');
  await page.locator('#photo-input').setInputFiles(file);
  await expect(page.getByRole('navigation', { name: 'Steps' })).toBeVisible({ timeout: 20_000 });
}
export async function trace(page: Page) {
  await button(page, 'Find the lines').click();
  await expect(button(page, 'Refine these lines')).toBeEnabled({ timeout: 40_000 });
}
export async function refine(page: Page) {
  await button(page, 'Refine these lines').click();
  await expect(page.getByText('What changed')).toBeVisible({ timeout: 20_000 });
}
export async function draw(page: Page) {
  await button(page, 'Draw on it').click();
  await expect(page.getByRole('toolbar', { name: 'Tools' })).toBeVisible();
}
export async function blank(page: Page) {
  await page.goto('./');
  await button(page, /New blank drawing/).click();
  await button(page, 'Create').click();
  await expect(page.getByTestId('canvas')).toBeVisible();
}

/** Automated accessibility rules (axe), colour contrast included. */
export async function accessible(page: Page) {
  // Colours are only final once a dialog or panel has finished fading in.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
  await page.evaluate(readFileSync('node_modules/axe-core/axe.min.js', 'utf8'));
  const found = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: typeof import('axe-core') }).axe;
    const r = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 100)).join(' | ')}`);
  });
  expect(found).toEqual([]);
}

/** Drags across the canvas; points are fractions of the visible canvas. */
export async function drag(page: Page, pts: [number, number][], steps = 8) {
  const b = (await page.getByTestId('canvas').boundingBox())!,
    at = ([x, y]: [number, number]) => [b.x + x * b.width, b.y + y * b.height] as const;
  await page.mouse.move(...at(pts[0]!));
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(...at(p), { steps });
  await page.mouse.up();
}
export const strokeCount = async (page: Page) => Number(/(\d+) strokes?\b/.exec((await page.locator('.status').textContent()) ?? '')?.[1] ?? -1);
export async function setSlider(page: Page, name: string, value: number) {
  await page.getByRole('textbox', { name: `${name}, exact value` }).fill(String(value));
  await page.keyboard.press('Enter');
}
export async function download(page: Page, act: () => Promise<unknown>) {
  const [d] = await Promise.all([page.waitForEvent('download'), act()]);
  return { name: d.suggestedFilename(), path: (await d.path())! };
}
