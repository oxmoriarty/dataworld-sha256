import { expect, test } from '@playwright/test';
import { centreNodePoint, dragFrom, openFixture } from './support/explorerFixture';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Explorer render safeguard on the 5,000-node fixture (P5.8, R-4.10 AC3 and AC4). Each test takes
 * a few seconds because nothing is laid out while the "too large to draw" panel is shown. The
 * 500 and 2,000-node timing benchmarks are in `explorer-scale.spec.ts` (`npm run bench:explorer`).
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

test('5,000 nodes: the panel replaces only the canvas; filters, Reset layout and export stay usable', async ({
  page,
}) => {
  await openFixture(page, site.origin, 'large');
  const panel = page.getByTestId('explorer-too-large');
  await expect(panel).toBeVisible({ timeout: 60_000 });
  await expect(panel).toContainText('Too large to draw, apply a filter');
  await expect(panel).toContainText('rendering safeguard');
  await expect(page.getByTestId('explorer-canvas')).toHaveCount(0);
  await expect(page.getByTestId('canvas-counts')).toContainText('Not drawn: 5000 entities');

  // Filters, search and Reset layout stay on the page.
  await expect(page.getByRole('group', { name: 'Entity types' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reset layout' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show all' })).toBeDisabled();
  // Search still lists matching entities while nothing is drawn.
  await page.getByRole('searchbox').fill('e0001');
  await expect(
    page.getByRole('list', { name: 'Search results' }).getByRole('button').first(),
  ).toBeVisible();

  // Reset layout is a no-op with nothing moved, and no error appears while the panel is shown.
  await expect(page.getByRole('button', { name: 'Reset layout' })).toBeDisabled();
  await expect(page.getByRole('alert')).toHaveCount(0);

  // Export CSV is on the Import page and does not depend on the Explorer panel.
  await page.getByRole('link', { name: 'Import', exact: true }).click();
  await page.getByRole('button', { name: /Load sample/ }).click();
  const exportButton = page.getByRole('button', { name: 'Export CSV' });
  await expect(exportButton).toBeEnabled();
  const downloads: string[] = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await exportButton.click();
  await expect.poll(() => downloads.length).toBe(2);
});

test('5,000 nodes: hiding types to 2,000 or fewer draws the graph and drags save', async ({
  page,
}) => {
  await openFixture(page, site.origin, 'large');
  const panel = page.getByTestId('explorer-too-large');
  await expect(panel).toBeVisible({ timeout: 60_000 });

  // Hiding types down to 2,000 or fewer draws the graph.
  const boxes = page.getByRole('group', { name: 'Entity types' }).getByRole('checkbox');
  const labels = await page
    .getByRole('group', { name: 'Entity types' })
    .locator('label')
    .allTextContents();
  const count = (l: string) => Number(/\((\d+)\)\s*$/.exec(l)?.[1] ?? 0);
  let remaining = 5000;
  for (let i = 0; i < labels.length && remaining > 2000; i++) {
    await boxes.nth(i).uncheck();
    remaining -= count(labels[i] ?? '');
  }
  expect(remaining).toBeLessThanOrEqual(2000);
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas).toBeVisible({ timeout: 60_000 });
  await expect(panel).toHaveCount(0);
  await expect(canvas.locator('.react-flow__node').first()).toBeVisible();
  await expect(page.getByTestId('canvas-counts')).toContainText(`Showing ${String(remaining)}`);

  // Drag a node: layout save path works while a filter is applied.
  const target = await centreNodePoint(page);
  await page.mouse.move(target.x, target.y);
  await dragFrom(page, target);
  await expect(page.getByRole('button', { name: 'Reset layout' })).toBeEnabled();
  await expect(canvas).toHaveAttribute('data-moved-nodes', '1');

  // Show all returns to the panel; Reset layout still works and nothing is blocked.
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(panel).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reset layout' })).toBeEnabled();
  await page.getByRole('button', { name: 'Reset layout' }).click();
  await expect(page.getByRole('button', { name: 'Reset layout' })).toBeDisabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
