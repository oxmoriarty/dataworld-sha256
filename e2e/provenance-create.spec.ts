import { expect, test } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Creating provenance records without a wallet (P11.4, R-8.1 AC1, R-5.3 AC2). The page has no
 * `window.ethereum`, and any read of it fails the test. Cloud mode is always on (design 16, items 1
 * and 2): records go to the account (the fake cloud project of the e2e build), and the bundled
 * sample, which is session only, takes none until a copy of it is saved to the account.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

test('creates records with no wallet provider and keeps them after a reload, and refuses the session-only sample', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__DW_E2E_INIT__ = { state: 'authenticated' };
    w.__ethereumReads = 0;
    Object.defineProperty(window, 'ethereum', {
      configurable: true,
      get() {
        (w.__ethereumReads as number) += 1;
        return undefined;
      },
    });
  });
  await page.goto(`${site.origin}/app/import`);
  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();

  // The sample is session only: the form is disabled and says why.
  await page.getByRole('link', { name: 'Provenance', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Provenance' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create record' })).toBeDisabled();
  await expect(
    page.getByText(
      /This world exists only in this session. Save a copy of it to your account first/,
    ),
  ).toBeVisible();

  // Save a copy to the account and select it. The copy takes records.
  await page.getByRole('button', { name: /^World:/ }).click();
  await page.getByRole('button', { name: 'Manage worlds' }).click();
  await page.getByRole('button', { name: 'Save a copy to my account' }).click();
  await expect(page.getByText(/A copy of the sample was saved on this device/)).toBeVisible();
  await page
    .getByRole('list', { name: 'Worlds' })
    .getByRole('button', { name: /Cloud: synced/ })
    .click();
  await expect(page.getByRole('button', { name: 'Create record' })).toBeEnabled();

  // Dataset snapshot from the Provenance page.
  await page.getByRole('button', { name: 'Create record' }).click();
  // Saved on this device and queued. The page never claims the account has it before the push.
  await expect(page.getByTestId('create-outcome')).toContainText(
    'Saved on this device, will sync to your account',
  );
  await expect(page.getByTestId('create-outcome')).not.toContainText(/^Saved to your account/);
  await expect(page.getByTestId('create-salt-warning')).toContainText('Keep the salt private');
  const cards = page.getByTestId('event-card');
  await expect(cards).toHaveCount(1);
  await expect(cards.first().getByTestId('status-chip')).toHaveText('Local only');
  await expect(cards.first().getByTestId('status-chip')).toHaveAttribute('data-status', 'local');
  await expect(
    cards.first().getByRole('button', { name: 'Export verification bundle' }),
  ).toBeDisabled();

  // Entity record from the Explorer inspector.
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await canvas.locator('.react-flow__node').first().click();
  const inspector = page.getByTestId('inspector');
  const key = (await inspector.getAttribute('data-entity-key')) ?? '';
  expect(key).not.toBe('');
  await inspector.getByRole('button', { name: 'Create provenance record for this entity' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Provenance' })).toBeVisible();
  await expect(page.getByLabel('Entity key')).toHaveValue(key);
  await page.getByLabel(/Note/).fill('planned outage');
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByTestId('create-outcome')).toContainText(
    'Saved on this device, will sync to your account',
  );
  await expect(page.getByTestId('event-card')).toHaveCount(2);

  // Once the queue has been pushed the account has the records, and they survive a reload.
  await expect(page.getByText(/Sync: synced/)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('event-card')).toHaveCount(2);
  await expect(page.getByTestId('status-chip')).toHaveText(['Local only', 'Local only']);

  expect(
    await page.evaluate(() => (window as unknown as Record<string, number>).__ethereumReads),
  ).toBe(0);
});
