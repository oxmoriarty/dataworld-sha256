import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/** Explorer selection, highlighting, dimming and clearing on the e2e build (P5.3). */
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

test('selects, highlights neighbours and edges, and clears by pane click and Escape', async ({
  page,
}) => {
  const canvas = await openExplorer(page);
  const nodes = canvas.locator('.react-flow__node');
  const dimmed = canvas.locator('.react-flow__node.dw-dimmed');

  await nodes.first().click();
  await expect(canvas).not.toHaveAttribute('data-selected-key', '');
  const lit = Number(await canvas.getAttribute('data-highlighted-nodes'));
  const litEdges = Number(await canvas.getAttribute('data-highlighted-edges'));
  expect(lit).toBeGreaterThan(1);
  expect(litEdges).toBeGreaterThanOrEqual(lit - 1);
  await expect(canvas.locator('.react-flow__node.dw-selected')).toHaveCount(1);
  await expect(canvas.locator('.react-flow__node.dw-neighbour')).toHaveCount(lit - 1);
  await expect(dimmed).toHaveCount(45 - lit);
  await expect(page.getByTestId('selection-status')).toContainText(`${String(lit - 1)} neighbour`);

  // Click empty canvas (pane) to clear.
  const box = await canvas.boundingBox();
  if (!box) throw new Error('no canvas box');
  await page.mouse.click(box.x + 4, box.y + 4);
  await expect(canvas).toHaveAttribute('data-selected-key', '');
  await expect(dimmed).toHaveCount(0);

  await nodes.first().click();
  await expect(canvas).not.toHaveAttribute('data-selected-key', '');
  await page.keyboard.press('Escape');
  await expect(canvas).toHaveAttribute('data-selected-key', '');
  await expect(dimmed).toHaveCount(0);
  await expect(canvas.locator('.react-flow__node.dw-selected')).toHaveCount(0);
});
