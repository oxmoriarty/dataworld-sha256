import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/** Compare view in the Explorer, e2e build (P7.7): Original and Simulated toggle and diff table. */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

async function runBs02(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}/app/import`);
  await page.getByRole('button', { name: /Load sample/ }).click();
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await page.getByLabel('Find entity').fill('bs-02');
  await page.getByRole('checkbox', { name: /bs-02/ }).check();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await expect(page.getByTestId('result-summary')).toHaveText(
    '1 disrupted, 15 affected, 22 relationships affected.',
  );
}

const keys = async (canvas: ReturnType<Page['getByTestId']>, attr: string) =>
  ((await canvas.getAttribute(attr)) ?? '').split(',').filter((k) => k !== '');

async function axeViolations(page: Page): Promise<string[]> {
  if (!(await page.evaluate(() => 'axe' in window))) {
    const source = readFileSync(
      createRequire(import.meta.url).resolve('axe-core/axe.min.js'),
      'utf8',
    );
    await page.addScriptTag({ content: source });
  }
  return page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: {
          run: () => Promise<{
            violations: { id: string; impact: string | null; nodes: { target: unknown }[] }[];
          }>;
        };
      }
    ).axe;
    const r = await axe.run();
    return r.violations.map(
      (v) => `${v.id} (${String(v.impact)}): ${JSON.stringify(v.nodes.map((n) => n.target))}`,
    );
  });
}

test('Original shows no disruption styling, Simulated restores it, the diff table shows the run, reset returns to baseline', async ({
  page,
}) => {
  await runBs02(page);
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);

  // Simulated is the default.
  await expect(page.getByRole('radio', { name: 'Simulated' })).toBeChecked();
  await expect(canvas).toHaveAttribute('data-compare-view', 'simulated');
  await expect(canvas).toHaveAttribute('data-scenario-active', 'true');
  expect(await keys(canvas, 'data-disrupted-keys')).toEqual(['bs-02']);

  // Diff table values (R-6.5 AC2), equal to the run shown in the Scenario Lab.
  const table = page.getByTestId('diff-table');
  await expect(table.getByRole('table').first()).toBeVisible();
  await expect(page.getByTestId('diff-changed-before')).toHaveText('0');
  await expect(page.getByTestId('diff-changed-after')).toHaveText('16');
  await expect(page.getByTestId('diff-rels-after')).toHaveText('22');
  const reachBefore = Number(await page.getByTestId('diff-reach-before').textContent());
  const reachAfter = Number(await page.getByTestId('diff-reach-after').textContent());
  expect(reachBefore).toBeGreaterThan(reachAfter);
  const groupsBefore = Number(await page.getByTestId('diff-groups-before').textContent());
  const groupsAfter = Number(await page.getByTestId('diff-groups-after').textContent());
  expect(groupsBefore).toBeGreaterThan(0);
  expect(groupsAfter).toBeGreaterThan(0);
  await expect(page.getByTestId('diff-changed')).toContainText('Lowden Cell Works (bs-02)');
  await expect(page.getByTestId('limitations')).toContainText(
    'Results reflect network connectivity only.',
  );

  // Original: no disruption styling anywhere.
  await page.getByRole('radio', { name: 'Original' }).check();
  await expect(canvas).toHaveAttribute('data-compare-view', 'original');
  await expect(canvas).toHaveAttribute('data-scenario-active', 'false');
  await expect(canvas).toHaveAttribute('data-disrupted-keys', '');
  await expect(canvas).toHaveAttribute('data-affected-keys', '');
  await expect(canvas).toHaveAttribute('data-retains-keys', '');
  await expect(canvas).toHaveAttribute('data-affected-edges', '');
  await expect(canvas.locator('[data-scenario-state]')).toHaveCount(0);
  await expect(canvas.locator('.dw-disrupted, .dw-affected, .dw-affected-edge')).toHaveCount(0);
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await expect(page.getByTestId('legend-scenario')).toHaveCount(0);
  await expect(page.getByTestId('diff-table')).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);

  // Simulated restores the styling.
  await page.getByRole('radio', { name: 'Simulated' }).check();
  await expect(canvas).toHaveAttribute('data-scenario-active', 'true');
  expect(await keys(canvas, 'data-disrupted-keys')).toEqual(['bs-02']);
  expect(await keys(canvas, 'data-affected-keys')).toHaveLength(15);
  await expect(canvas.locator('[data-scenario-state="disrupted"]')).toHaveCount(1);
  expect(await axeViolations(page)).toEqual([]);

  // Reset in the Scenario Lab returns the Explorer to baseline, with no toggle or table.
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await page.getByRole('button', { name: 'Reset scenario' }).click();
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await expect(canvas).toHaveAttribute('data-scenario-active', 'false');
  await expect(page.getByTestId('compare-toggle')).toHaveCount(0);
  await expect(page.getByTestId('diff-table')).toHaveCount(0);
  await expect(canvas.locator('[data-scenario-state]')).toHaveCount(0);
});
