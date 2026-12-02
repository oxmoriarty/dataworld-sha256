import { expect, test } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/** Explorer canvas on the e2e build (P5.2): rendering, controls, legend and screenshots. */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

const SIZES = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 1024, height: 768 },
  { name: 'phone', width: 390, height: 844 },
] as const;

test('renders the sample world with controls, minimap, legend and arrowheads', async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}/app/import`);
  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('link', { name: 'Open Explorer' })).toBeVisible();
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();

  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas).toBeVisible();
  await expect(page.getByTestId('selected-world')).toContainText('Synthetic data');
  await expect(page.getByTestId('canvas-counts')).toContainText('45 entities and 75 relationships');
  await expect(canvas.locator('.react-flow__node').first()).toBeVisible();
  expect(await canvas.locator('.react-flow__node').count()).toBeGreaterThan(0);
  expect(await canvas.locator('.react-flow__edge').count()).toBeGreaterThan(0);
  await expect(canvas.locator('marker')).not.toHaveCount(0);
  await expect(canvas.locator('.react-flow__edge-path[marker-end]').first()).toBeAttached();
  await expect(canvas.getByRole('button', { name: /zoom in/i })).toBeVisible();
  await expect(canvas.getByRole('button', { name: /zoom out/i })).toBeVisible();
  await expect(canvas.getByRole('button', { name: /fit view/i })).toBeVisible();
  await expect(canvas.locator('.react-flow__minimap')).toBeVisible();
  const legend = page.getByRole('region', { name: 'Legend' });
  await expect(legend).toContainText('Raw material supplier');
  await expect(legend).toContainText('Retail destination');

  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await expect(canvas).toBeVisible();
    // Wait until the canvas has taken its new width before fitting.
    await expect
      .poll(async () => (await canvas.boundingBox())?.width ?? 0)
      .toBeLessThanOrEqual(size.width);
    await canvas.getByRole('button', { name: /fit view/i }).click();
    await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
    await expect
      .poll(async () => {
        const box = await canvas.boundingBox();
        const boxes = await canvas
          .locator('.react-flow__node')
          .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
        if (!box) return false;
        return boxes.every(
          (r) =>
            r.left >= box.x - 1 &&
            r.top >= box.y - 1 &&
            r.right <= box.x + box.width + 1 &&
            r.bottom <= box.y + box.height + 1,
        );
      })
      .toBe(true);
    await testInfo.attach(`explorer-${size.name}-${String(size.width)}x${String(size.height)}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  }
});
