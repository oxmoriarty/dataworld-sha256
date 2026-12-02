import { expect, test } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Import UI on the e2e build (P3.5). The real module-worker CSV adapter parses the files; the
 * session comes from the FakeAuthService driver. The worker and Papa Parse must load only after
 * a signed-in visitor opens /app/import.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

const ENTITIES = 'id,type,name\na,Supplier,Alpha\nb,Factory,Beta\n';
const RELATIONSHIPS = 'source id,destination id,relationship type\na,b,supplies\n';

test('a signed-in user imports two CSV files through the real worker', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  const workerUrls: string[] = [];
  page.on('worker', (w) => workerUrls.push(w.url()));
  await page.goto(`${site.origin}/app/import`);
  await expect(page.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();

  await page.getByLabel('Entities file (CSV)').setInputFiles({
    name: 'entities.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(ENTITIES),
  });
  await page.getByLabel('Relationships file (CSV)').setInputFiles({
    name: 'relationships.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(RELATIONSHIPS),
  });
  const buttons = page.getByRole('button', { name: 'Use suggested mapping' });
  await expect(buttons).toHaveCount(2);
  await buttons.nth(0).click();
  await buttons.nth(1).click();
  await expect(page.getByText(/No world has been created yet/)).toBeVisible();
  await page.getByLabel('World name').fill('E2E world');
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByRole('heading', { name: 'World created' })).toBeVisible();
  expect(workerUrls.some((u) => u.includes('csv.worker'))).toBe(true);
});

test('a binary file named .csv shows the error panel and a valid file recovers', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}/app/import`);
  await page.getByLabel('Entities file (CSV)').setInputFiles({
    name: 'bad.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from([0, 1, 2, 0, 0, 3, 0, 0]),
  });
  await expect(page.getByText('This file could not be imported.')).toBeVisible();
  await page.getByLabel('Entities file (CSV)').setInputFiles({
    name: 'entities.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(ENTITIES),
  });
  await expect(page.getByRole('group', { name: 'Map entities file columns' })).toBeVisible();
  await expect(page.getByText('This file could not be imported.')).toHaveCount(0);
});
