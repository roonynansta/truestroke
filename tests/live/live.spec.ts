import { expect, test } from '@playwright/test';
import { glossyIcon } from '../../scripts/lib/logos';
import { encodePng } from '../../scripts/lib/png';

test('the published app opens, takes a picture, keeps to itself and works offline', async ({ page, context }, info) => {
  const problems: string[] = [],
    home = new URL(info.project.use.baseURL!);
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).host !== home.host) problems.push(`outside request: ${r.url()}`);
  });
  await page.goto('./');
  await page.waitForFunction(() => navigator.serviceWorker.ready.then((r) => !!r.active));
  await page.reload();
  const bolt = { name: 'bolt.png', mimeType: 'image/png', buffer: Buffer.from(encodePng(await glossyIcon('bolt', 240))) };
  await page.locator('#photo-input').setInputFiles(bolt);
  await expect(page.getByText(/looks like a shiny logo/)).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: info.outputPath('opened.png') });
  await context.setOffline(true);
  await page.goto('./');
  await expect(page.getByRole('button', { name: /Import a drawing/ })).toBeVisible({ timeout: 30_000 });
  expect(problems).toEqual([]);
});
