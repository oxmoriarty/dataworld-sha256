import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Application data deletion on the e2e build (P16.14, R-19.6, R-19.8). The e2e build keeps a fake
 * cloud project in the page, so this checks the app behaviour, not the live project. The account
 * stays signed in and usable after "Delete all my data".
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

async function importWorldWithKeptFile(page: Page): Promise<void> {
  await page.goto(`${site.origin}/app/import`);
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
  await page.getByLabel('World name').fill('Doomed world');
  await page.getByLabel('Keep a copy of the original CSV file(s) in my account').check();
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByRole('heading', { name: 'World created' })).toBeVisible();
}

test('"Delete all my data" removes the world, its record and its kept file, and leaves the account signed in', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await importWorldWithKeptFile(page);

  // A provenance record for the new world.
  await page.getByRole('link', { name: 'Provenance', exact: true }).click();
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByTestId('create-outcome')).toContainText(
    'Saved on this device, will sync to your account',
  );
  await expect(page.getByTestId('event-card')).toHaveCount(1);
  // Event deletion is offered with the on-chain notice and the account sentence.
  await expect(page.getByTestId('delete-event')).toContainText(
    'does not remove an anchor from the chain',
  );
  await expect(page.getByTestId('delete-event')).toContainText('Your account is unaffected');

  // The kept file is listed and the delete-all control carries the account sentence.
  await page
    .getByRole('navigation', { name: 'Application' })
    .getByRole('link', { name: 'Account' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible();
  await expect(page.getByTestId('kept-files')).toContainText('entities.csv');
  await expect(page.getByRole('button', { name: /delete (my |your )?account/i })).toHaveCount(0);

  await page.getByRole('button', { name: 'Delete all my data' }).click();
  const confirm = page.getByRole('button', { name: 'Confirm delete all my data' });
  await expect(confirm).toBeDisabled();
  await expect(page.getByRole('group', { name: 'Confirm Delete all my data' })).toContainText(
    'Anchors already recorded on Base Sepolia',
  );
  await page.getByLabel(/Type/).fill('delete all my data');
  await expect(confirm).toBeEnabled();
  await confirm.click();

  const result = page.getByTestId('delete-all-result');
  await expect(result).toContainText('All of your application data was deleted.');
  await expect(result).toContainText('Your account is unaffected');
  await expect(result).toContainText('Base Sepolia');
  await expect(page.getByTestId('kept-files')).toContainText('No original files are kept');

  // Nothing is left in the account, and the account is still signed in.
  await page.getByRole('link', { name: 'Provenance', exact: true }).click();
  await expect(page.getByTestId('no-events')).toBeVisible();
  // The world list is empty, so the switcher has nothing to offer.
  await expect(page.getByRole('button', { name: 'World: none selected' })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Account' }).first()).toBeVisible();
});
