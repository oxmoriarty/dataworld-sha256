import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { DISRUPTIONS } from '../src/data/sample/disruptions';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Report view on the e2e build (P8.2): run bs-02 in the Scenario Lab, open Reports, click an
 * entity and see the Explorer select it with the inspector open, and check the print layout.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

const bs02 = DISRUPTIONS.find((s) => s.disabled === 'bs-02');
const target = [...(bs02?.downstream ?? [])].sort()[0] ?? '';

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

async function openReport(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}/app/import`);
  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();
  await page.getByRole('link', { name: 'Reports', exact: true }).click();
  await expect(page.getByTestId('no-scenario')).toBeVisible();
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await page.getByLabel('Find entity').fill('bs-02');
  await page.getByRole('checkbox', { name: /bs-02/ }).check();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await expect(page.getByTestId('result-summary')).toBeVisible();
  await page.getByRole('link', { name: 'Reports', exact: true }).click();
  await expect(page.getByTestId('report')).toBeVisible();
}

test('clicking an entity in the report selects it in the Explorer and opens the inspector', async ({
  page,
}) => {
  await openReport(page);
  const report = page.getByTestId('report');
  await expect(report.getByRole('heading', { level: 3, name: 'Summary' })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);

  const link = report
    .locator(`a[href="/app/explorer?entity=${encodeURIComponent(target)}"]`)
    .first();
  await link.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Explorer' })).toBeVisible();
  await expect(page.getByTestId('report')).toHaveCount(0);
  await expect(page.getByTestId('explorer-canvas')).toHaveAttribute('data-selected-key', target);
  await expect(page.getByTestId('inspector')).toHaveAttribute('data-entity-key', target);
});

test('an unknown entity query is ignored by the Explorer', async ({ page }) => {
  await openReport(page);
  // A reload would drop the session world, so change the address inside the running app.
  await page.evaluate(() => {
    window.history.pushState(null, '', '/app/explorer?entity=does-not-exist');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByTestId('explorer-canvas')).toBeVisible();
  await expect(page.getByTestId('explorer-canvas')).toHaveAttribute('data-selected-key', '');
});

test('printing hides the app chrome and keeps the report and limitations', async ({ page }) => {
  await openReport(page);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('header')).toBeHidden();
  await expect(page.getByRole('navigation', { name: 'Application' })).toBeHidden();
  await expect(page.getByTestId('report')).toBeVisible();
  await expect(page.getByTestId('limitations')).toBeVisible();
  await expect(page.getByTestId('report-glossary')).toBeVisible();
});

test('downloads the JSON and Markdown report, and a second download is byte-identical', async ({
  page,
}) => {
  await openReport(page);
  const save = async (name: string): Promise<{ file: string; text: string }> => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name }).click(),
    ]);
    const path = await download.path();
    return { file: download.suggestedFilename(), text: readFileSync(path, 'utf8') };
  };

  const json = await save('Download JSON');
  expect(json.file).toMatch(/^impact-report-.+-unsaved\.json$/);
  const parsed = JSON.parse(json.text) as {
    summary: { counts: { affectedEntities: number } };
    affectedByType: { entities: unknown[] }[];
  };
  expect(parsed.summary.counts.affectedEntities).toBe(15);
  expect(parsed.affectedByType.reduce((n, g) => n + g.entities.length, 0)).toBe(15);
  expect((await save('Download JSON')).text).toBe(json.text);

  const markdown = await save('Download Markdown');
  expect(markdown.file).toMatch(/^impact-report-.+-unsaved\.md$/);
  expect(markdown.text).toMatch(/^## Limitations$/m);
  expect((await save('Download Markdown')).text).toBe(markdown.text);
});
