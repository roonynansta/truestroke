/** Runs alone, after the other browser tests, so the times it prints are not shared with them. */
import { draw, expect, refine, strokeCount, test, trace } from './kit';

for (const [w, h] of [
  [512, 512],
  [1024, 1024],
  [2048, 2048],
  [4000, 3000],
] as const)
  test(`handles a ${w} x ${h} picture`, async ({ page }) => {
    await page.goto('./');
    const bytes = await page.evaluate(
      async ([w, h]) => {
        const i = await createImageBitmap(await (await fetch('./samples/hatched-pear.jpg')).blob()),
          c = new OffscreenCanvas(w, h),
          x = c.getContext('2d')!;
        x.fillStyle = '#faf9f5';
        x.fillRect(0, 0, w, h);
        const s = Math.min(w, h);
        x.drawImage(i, (w - s) / 2, (h - s) / 2, s, s);
        return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer())];
      },
      [w, h] as const,
    );
    await page.locator('#photo-input').setInputFiles({ name: 'big.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(bytes) });
    const start = Date.now();
    await trace(page);
    console.log(`TIMING ${w}x${h}: prepare + trace ${Date.now() - start} ms`);
    await refine(page);
    await draw(page);
    expect(await strokeCount(page)).toBeGreaterThan(3);
  });
