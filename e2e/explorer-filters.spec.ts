import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/** Explorer type filters on the sample world (P5.5, R-4.6). */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

async function openExplorer(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}/app/import`);
  await page.getByRole('button', { name: /Load sample/ }).click();
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  return canvas;
}

test('hides types, updates counts and Show all restores 45 and 75', async ({ page }) => {
  const canvas = await openExplorer(page);
  const counts = page.getByTestId('canvas-counts');
  await expect(counts).toContainText('45 entities and 75 relationships');
  const showAll = page.getByRole('button', { name: 'Show all' });
  await expect(showAll).toBeDisabled();

  const shown = async () => {
    const m = /Showing (\d+) entities and (\d+) relationships\./.exec(
      (await counts.textContent()) ?? '',
    );
    return { entities: Number(m?.[1]), edges: Number(m?.[2]) };
  };

  const relBoxes = page.getByRole('group', { name: 'Relationship types' }).getByRole('checkbox');
  await relBoxes.first().uncheck();
  await expect(showAll).toBeEnabled();
  await expect.poll(async () => (await shown()).edges).toBeLessThan(75);
  expect((await shown()).entities).toBe(45);
  const edgesAfterRel = (await shown()).edges;
  await expect(counts).toContainText('Filtered from 45 entities and 75 relationships');

  const entityBoxes = page.getByRole('group', { name: 'Entity types' }).getByRole('checkbox');
  await entityBoxes.first().uncheck();
  await expect(canvas.locator('.react-flow__node')).not.toHaveCount(45);
  await expect.poll(async () => (await shown()).entities).toBeLessThan(45);
  expect((await shown()).edges).toBeLessThanOrEqual(edgesAfterRel);

  await showAll.click();
  await expect(counts).toContainText('Showing 45 entities and 75 relationships.');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await expect(showAll).toBeDisabled();
});
