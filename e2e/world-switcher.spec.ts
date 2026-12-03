import { expect, test } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/** World switcher on the e2e build (P3.7): import, switch, and check Explorer and Dashboard. */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

test('switching worlds updates Explorer and Dashboard, with accurate badges', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}/app/import`);
  await expect(page.getByRole('button', { name: /World: none selected/ })).toBeVisible();

  await page.getByLabel('Entities file (CSV)').setInputFiles({
    name: 'entities.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('id,type,name\na,Supplier,Alpha\nb,Factory,Beta\n'),
  });
  await page.getByLabel('Relationships file (CSV)').setInputFiles({
    name: 'relationships.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('source id,destination id,relationship type\na,b,supplies\n'),
  });
  const buttons = page.getByRole('button', { name: 'Use suggested mapping' });
  await expect(buttons).toHaveCount(2);
  await buttons.nth(0).click();
  await buttons.nth(1).click();
  await page.getByLabel('World name').fill('E2E world');
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByRole('heading', { name: 'World created' })).toBeVisible();
  await expect(page.getByRole('button', { name: /World: E2E world/ })).toBeVisible();

  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();

  await page.getByRole('button', { name: /^World:/ }).click();
  const list = page.getByRole('list', { name: 'Worlds' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  // The imported world is saved to the cloud. The sample is session only and is never saved.
  const imported = list.getByRole('listitem').filter({ hasText: 'E2E world' });
  const sample = list.getByRole('listitem').filter({ hasText: 'Synthetic data' });
  await expect(imported).toContainText('Cloud: synced');
  await expect(sample).toContainText('Bundled sample: this session only');
  await expect(list).not.toContainText('Local draft');
  await list.getByRole('button', { name: /E2E world/ }).click();

  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const explorer = page.getByTestId('selected-world');
  await expect(explorer).toContainText('E2E world');
  await expect(explorer).toContainText('2 entities, 1 relationships');
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page.getByTestId('selected-world')).toContainText('E2E world');

  await page.getByRole('button', { name: /^World:/ }).click();
  await page
    .getByRole('list', { name: 'Worlds' })
    .getByRole('button', { name: /Synthetic data/ })
    .click();
  await expect(page.getByTestId('selected-world')).toContainText('Synthetic data');
  await expect(page.getByTestId('selected-world')).not.toContainText('E2E world');
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(page.getByTestId('selected-world')).not.toContainText('E2E world');
  await expect(page.getByTestId('selected-world')).toContainText(
    'Bundled sample: this session only',
  );
});
