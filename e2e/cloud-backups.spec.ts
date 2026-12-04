import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Cloud backups through the browser (P18.5): save a backup to the account, list it, download it,
 * restore from it and delete it, against the e2e build's in-page fake project (tables and Storage).
 * The fake lives in the page, so the spec moves between views with links and never reloads.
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

/** Loads the sample, saves a copy to the account and waits until the copy reached the cloud. */
async function cloudWorld(page: Page): Promise<void> {
  await signedIn(page);
  await page.goto(`${site.origin}/app/import`);
  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();
  await page.getByRole('button', { name: /^World:/ }).click();
  await page.getByRole('button', { name: 'Manage worlds' }).click();
  await page.getByRole('button', { name: 'Save a copy to my account' }).click();
  await expect(page.getByText(/A copy of the sample was saved on this device/)).toBeVisible();
  await page
    .getByRole('list', { name: 'Worlds' })
    .getByRole('button', { name: /Cloud: synced/ })
    .click();
}

test('saves a backup to the account, lists it, downloads it, restores from it and deletes it', async ({
  page,
}) => {
  await cloudWorld(page);
  await page.getByRole('link', { name: 'Backup & Data', exact: true }).click();
  await expect(page.getByTestId('counts')).toBeVisible();
  await expect(page.getByTestId('cloud-backups-empty')).toBeVisible();

  // Save.
  await page.getByRole('button', { name: 'Save backup to my account' }).click();
  await expect(page.getByTestId('cloud-save-done')).toContainText('to your account');
  const item = page.getByTestId('cloud-backup');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('UTC');
  const rows = await page.evaluate(() => {
    const hook = (
      window as unknown as Record<string, { rows: (t: string) => unknown[] } | undefined>
    ).__DW_E2E_CLOUD__;
    return hook?.rows('world_backups') ?? null;
  });
  expect(rows).toHaveLength(1);
  expect(rows?.[0]).toMatchObject({ upload_state: 'uploaded' });

  // Download from the account: the file is the backup, and the local download is the same format.
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Download cloud backup of/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^dataworld-backup-.*\.json$/);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dw-cloud-backup-')), 'b.json');
  await download.saveAs(file);
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { format: string; version: number };
  expect(parsed).toMatchObject({ format: 'dataworld.backup', version: 1 });

  // Restore from the account through the restore flow: a new world, nothing replaced.
  await page.getByRole('button', { name: /^Restore from cloud backup of/ }).click();
  await expect(page.getByTestId('restore-preview')).toBeVisible();
  await page.getByRole('button', { name: 'Restore as a new world' }).click();
  await expect(page.getByTestId('restore-done')).toContainText('Restored as a new world');

  // Delete: confirmation first, and the account stays.
  await page.getByRole('button', { name: /^Delete cloud backup of/ }).click();
  await expect(
    page.getByRole('group', { name: /Confirm deleting the cloud backup/ }),
  ).toContainText('Your account is unaffected');
  await page.getByRole('button', { name: 'Confirm delete of cloud backup' }).click();
  await expect(page.getByTestId('cloud-backups-empty')).toBeVisible();
  await expect(page.getByTestId('cloud-backups-message')).toContainText(
    'Your account is unaffected',
  );
});

test('goes offline: the cloud backup controls say they need a connection and the download still works', async ({
  page,
  context,
}) => {
  await cloudWorld(page);
  await page.getByRole('link', { name: 'Backup & Data', exact: true }).click();
  await expect(page.getByTestId('counts')).toBeVisible();
  await context.setOffline(true);
  const save = page.getByRole('button', { name: 'Save backup to my account' });
  await expect(save).toBeDisabled();
  await expect(page.getByText(/Saving a backup to your account needs a connection/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download backup' })).toBeEnabled();
  await context.setOffline(false);
  await expect(save).toBeEnabled();
});
