import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Backup export and restore through the browser (P18.2, P18.3). The e2e build keeps one fake cloud
 * project per tab, so a second browser context is a fresh profile with an empty account: what it
 * restores can only come from the file.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

async function signedIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
}

const NOTICE =
  'Restoring a backup does not restore anything on-chain. Verify each record against Base Sepolia.';

test('exports a world with a provenance record and restores it in a fresh profile after login', async ({
  page,
  browser,
}) => {
  await signedIn(page);
  await page.goto(`${site.origin}/app/import`);
  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();
  await page.getByRole('button', { name: /^World:/ }).click();
  await page.getByRole('button', { name: 'Manage worlds' }).click();
  await page.getByRole('button', { name: 'Save a copy to my account' }).click();
  // The copy is saved on this device first. "Cloud: synced" appears only after the push.
  await expect(page.getByText(/A copy of the sample was saved on this device/)).toBeVisible();
  await page
    .getByRole('list', { name: 'Worlds' })
    .getByRole('button', { name: /Cloud: synced/ })
    .click();
  await page.getByRole('link', { name: 'Provenance', exact: true }).click();
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByTestId('create-outcome')).toContainText(
    'Saved on this device, will sync to your account',
  );
  const hash = (await page.getByTestId('event-hash').first().textContent()) ?? '';
  expect(hash).toMatch(/^0x[0-9a-f]{64}$/);

  // Export: size and the private-data warning are shown before the download.
  await page.goto(`${site.origin}/app/backup`);
  await expect(page.getByTestId('counts')).toContainText('Provenance records1');
  await expect(page.getByTestId('file-size')).toContainText(/File size: [\d.]+ (kB|MB|B)/);
  await expect(page.getByTestId('backup-salt-warning')).toContainText('private salts');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup' }).click();
  const download = await downloadPromise;
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dw-backup-')), 'backup.json');
  await download.saveAs(file);

  // A fresh profile: no storage, an empty account. Log in, then restore.
  const fresh = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const other = await fresh.newPage();
    await signedIn(other);
    await other.goto(`${site.origin}/app/backup`);
    await expect(other.getByTestId('no-world')).toBeVisible();
    await expect(other.getByTestId('restore-notice')).toHaveText(NOTICE);
    await other.getByLabel('Backup file').setInputFiles(file);
    await expect(other.getByTestId('restore-counts')).toContainText('Provenance records1');
    await expect(other.getByTestId('dataset-hash-warning')).toHaveCount(0);
    await other.getByRole('button', { name: 'Restore as a new world' }).click();
    await expect(other.getByTestId('restore-done')).toContainText('Restored as a new world');
    await expect(other.getByTestId('restore-done-notice')).toHaveText(NOTICE);

    // The world is in the account list and the record came with it, unchanged.
    await other.getByRole('link', { name: 'Provenance', exact: true }).click();
    await expect(other.getByTestId('event-card')).toHaveCount(1);
    await expect(other.getByTestId('event-hash')).toHaveText(hash);
  } finally {
    await fresh.close();
  }
});

test('refuses a damaged backup without saving anything', async ({ page }) => {
  await signedIn(page);
  await page.goto(`${site.origin}/app/backup`);
  await page.getByLabel('Backup file').setInputFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"format":"dataworld.backup","version":1'),
  });
  await expect(page.getByTestId('restore-invalid')).toContainText('Nothing was saved');
  await expect(page.getByRole('button', { name: 'Restore as a new world' })).toHaveCount(0);
});
