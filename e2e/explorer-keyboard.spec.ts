import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/** Keyboard-only selection and an axe scan of the Explorer on the e2e build (P5.7). */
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

test('Tab reaches a node, Enter selects it and Escape clears', async ({ page }) => {
  const canvas = await openExplorer(page);
  const node = canvas.locator('.react-flow__node').first();
  await node.focus();
  await expect(node).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(canvas).not.toHaveAttribute('data-selected-key', '');
  await expect(page.getByTestId('selection-status')).toContainText('Selected');
  await expect(node).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(canvas).toHaveAttribute('data-selected-key', '');

  // Tab moves focus on to the next node.
  await node.focus();
  await page.keyboard.press('Tab');
  await expect(canvas.locator('.react-flow__node:focus')).toHaveCount(1);
  await expect(node).not.toBeFocused();
  await page.keyboard.press('Space');
  await expect(canvas).not.toHaveAttribute('data-selected-key', '');
});

test('help closes with Escape and focus returns to its button', async ({ page }) => {
  const canvas = await openExplorer(page);
  const button = page.getByRole('button', { name: 'Keyboard help' });
  await canvas.locator('.react-flow__node').first().focus();
  await page.keyboard.press('Enter');
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toBeFocused();
  // That Escape only closed the help; the selection stays.
  await expect(canvas).not.toHaveAttribute('data-selected-key', '');
});

test('has no serious or critical axe violations', async ({ page }) => {
  await openExplorer(page);
  await page.getByRole('button', { name: 'Keyboard help' }).click();
  const source = readFileSync(
    createRequire(import.meta.url).resolve('axe-core/axe.min.js'),
    'utf8',
  );
  await page.addScriptTag({ content: source });
  const violations = await page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: {
          run: () => Promise<{
            violations: {
              id: string;
              impact: string | null;
              nodes: { target: unknown }[];
            }[];
          }>;
        };
      }
    ).axe;
    const r = await axe.run();
    return r.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id} (${String(v.impact)}): ${JSON.stringify(v.nodes.map((n) => n.target))}`);
  });
  expect(violations).toEqual([]);
});
