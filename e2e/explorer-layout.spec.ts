import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/** Dragging nodes and Reset layout on the sample world (P5.6, R-4.2 AC4). */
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

test('drags a node, keeps it moved, and Reset layout restores it', async ({ page }) => {
  const canvas = await openExplorer(page);
  const reset = page.getByRole('button', { name: 'Reset layout' });
  await expect(reset).toBeDisabled();

  // Drag the node nearest the canvas centre, away from the minimap and controls.
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('canvas has no box');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const nodes = canvas.locator('.react-flow__node');
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < (await nodes.count()); i++) {
    const b = await nodes.nth(i).boundingBox();
    if (!b) continue;
    const d = Math.hypot(b.x + b.width / 2 - cx, b.y + b.height / 2 - cy);
    if (d < bestDistance) {
      best = i;
      bestDistance = d;
    }
  }
  const node = nodes.nth(best);
  const before = await node.boundingBox();
  if (!before) throw new Error('node has no box');
  const x = before.x + before.width / 2;
  const y = before.y + before.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 30, { steps: 4 });
  await page.mouse.move(x + 90, y + 60, { steps: 4 });
  await page.mouse.up();

  await expect(reset).toBeEnabled();
  await expect(canvas).toHaveAttribute('data-moved-nodes', '1');
  const moved = await node.boundingBox();
  expect(Math.abs((moved?.x ?? 0) - before.x)).toBeGreaterThan(20);

  await reset.click();
  await expect(reset).toBeDisabled();
  await expect(canvas).toHaveAttribute('data-moved-nodes', '0');
  // The page may scroll when the button is clicked, so compare positions inside the canvas.
  const after = await node.boundingBox();
  const boxAfter = await canvas.boundingBox();
  expect(Math.abs((after?.x ?? 0) - (boxAfter?.x ?? 0) - (before.x - box.x))).toBeLessThan(1);
  expect(Math.abs((after?.y ?? 0) - (boxAfter?.y ?? 0) - (before.y - box.y))).toBeLessThan(1);
});
