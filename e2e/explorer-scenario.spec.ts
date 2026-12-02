import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/** Scenario styling and the inspector scenario section in the Explorer, e2e build (P7.6). */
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

test('Explorer styles the scenario sets, the inspector explains one entity, reset restores baseline', async ({
  page,
}) => {
  await runBs02(page);
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await expect(page.getByTestId('scenario-strip')).toContainText(
    'Scenario shown: 1 disrupted, 15 affected, 22 relationships affected.',
  );
  await expect(page.getByTestId('limitations')).toContainText(
    'Results reflect network connectivity only.',
  );

  const disrupted = await keys(canvas, 'data-disrupted-keys');
  const affected = await keys(canvas, 'data-affected-keys');
  const retains = await keys(canvas, 'data-retains-keys');
  expect(disrupted).toEqual(['bs-02']);
  expect(affected).toHaveLength(15);
  expect(await keys(canvas, 'data-affected-edges')).toHaveLength(22);
  for (const k of retains) expect(affected).toContain(k);

  // Every node carries the state that its set says, and shows a text label.
  const state = (k: string) =>
    canvas.locator(`.react-flow__node[data-id="${k}"] [data-scenario-state]`);
  await expect(state('bs-02')).toHaveAttribute('data-scenario-state', 'disrupted');
  await expect(state('bs-02')).toContainText('Disrupted');
  await expect(canvas.locator('[data-scenario-state="disrupted"]')).toHaveCount(1);
  await expect(
    canvas.locator('[data-scenario-state="affected"], [data-scenario-state="retains"]'),
  ).toHaveCount(15);
  await expect(canvas.locator('[data-scenario-state="retains"]')).toHaveCount(retains.length);

  // Inspector: role, disrupting entity and one shortest path.
  const target = affected[0] ?? '';
  await canvas.locator(`.react-flow__node[data-id="${target}"]`).click();
  await expect(page.getByTestId('inspector-role')).toHaveText('Affected');
  await expect(page.getByTestId('inspector-disrupting')).toContainText('Lowden Cell Works');
  const path = (
    (await page.getByTestId('inspector-path').getAttribute('data-path-keys')) ?? ''
  ).split(',');
  expect(path[0]).toBe('bs-02');
  expect(path.at(-1)).toBe(target);

  // axe on the page with a scenario shown and an entity selected.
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
            violations: { id: string; impact: string | null; nodes: { target: unknown }[] }[];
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

  // Reset in the Scenario Lab returns the Explorer to baseline.
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await page.getByRole('button', { name: 'Reset scenario' }).click();
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await expect(canvas).toHaveAttribute('data-scenario-active', 'false');
  await expect(canvas).toHaveAttribute('data-affected-keys', '');
  await expect(canvas.locator('[data-scenario-state]')).toHaveCount(0);
  await expect(page.getByTestId('scenario-strip')).toHaveCount(0);
  await expect(canvas.locator('.dw-affected-edge')).toHaveCount(0);
});
