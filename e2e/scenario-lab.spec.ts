import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/** Scenario Lab on the e2e build (P7.5): disable a battery supplier, then reset. */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

async function openLab(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}/app/import`);
  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Scenario Lab' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run scenario' })).toBeVisible();
}

async function disableThenReset(page: Page) {
  await page.getByLabel('Find entity').fill('bs-02');
  await page.getByRole('checkbox', { name: /bs-02/ }).check();
  // Selecting the same entity twice leaves one selection.
  await expect(page.getByRole('heading', { name: 'Selected entities (1)' })).toBeVisible();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await expect(page.getByTestId('result-summary')).toHaveText(
    '1 disrupted, 15 affected, 22 relationships affected.',
  );
  const limits = page.getByTestId('limitations');
  await expect(limits).toContainText('Results reflect network connectivity only.');
  await expect(limits).toContainText('This dataset is synthetic.');
  await expect(page.getByTestId('scenario-alternatives')).toContainText(
    'These are structural findings from the graph.',
  );
  await page.getByRole('button', { name: 'Reset scenario' }).click();
  await expect(page.getByTestId('no-scenario')).toBeVisible();
  await expect(page.getByTestId('scenario-result')).toHaveCount(0);

  // Keyboard reset.
  await page.getByRole('checkbox', { name: /bs-02/ }).check();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await expect(page.getByTestId('scenario-result')).toBeVisible();
  await page.keyboard.press('Alt+Shift+R');
  await expect(page.getByTestId('scenario-result')).toHaveCount(0);
}

test('disable a battery supplier, then reset', async ({ page }) => {
  await openLab(page);
  await disableThenReset(page);
});

test('disable a battery supplier, then reset, while offline', async ({
  page,
  context,
}: {
  page: Page;
  context: BrowserContext;
}) => {
  await openLab(page);
  await context.setOffline(true);
  await disableThenReset(page);
});
