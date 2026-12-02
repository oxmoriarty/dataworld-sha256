import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/** Explorer search: results list, select and centre on the e2e build (P5.4, R-4.5). */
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

test('searches, selects a result and centres the viewport on it', async ({ page }) => {
  const canvas = await openExplorer(page);
  const viewport = canvas.locator('.react-flow__viewport');
  const before = await viewport.getAttribute('style');

  const input = page.getByLabel('Search entities');
  await input.fill('zzzz-no-such-entity');
  await expect(page.getByText(/No entities match/)).toBeVisible();

  await input.fill('a');
  const results = page.getByRole('list', { name: 'Search results' }).getByRole('button');
  await expect(results.first()).toBeVisible();
  await results.first().click();

  await expect(canvas).not.toHaveAttribute('data-selected-key', '');
  await expect(viewport).not.toHaveAttribute('style', before ?? '');
  const selectedNode = canvas.locator('.react-flow__node.dw-selected');
  await expect(selectedNode).toHaveCount(1);
  // After the animation the selected node sits near the middle of the canvas.
  await expect(async () => {
    const c = await canvas.boundingBox();
    const n = await selectedNode.boundingBox();
    if (!c || !n) throw new Error('no box');
    expect(Math.abs(n.x + n.width / 2 - (c.x + c.width / 2))).toBeLessThan(40);
    expect(Math.abs(n.y + n.height / 2 - (c.y + c.height / 2))).toBeLessThan(40);
  }).toPass();

  // Escape in the search box keeps the selection.
  await input.focus();
  await page.keyboard.press('Escape');
  await expect(canvas).not.toHaveAttribute('data-selected-key', '');
});
