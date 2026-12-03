import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Cache ownership on logout (P17.2). Runs against the e2e build, where a FakeAuthService replaces
 * Supabase. The user's database is created through the hook, because nothing in the app creates
 * it before P17.3.
 */
test.use({ serviceWorkers: 'block' });

const hook = (page: Page, call: string) => page.evaluate<unknown>(`window.__DW_E2E_AUTH__.${call}`);
const databases = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

async function start(page: Page, outbox = 0) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}/app`);
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  await hook(page, `seedLocalData(${String(outbox)})`);
  expect(await databases(page)).toEqual(['dataworld:e2e-user']);
}

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Sign out and local data' });
const signOut = (page: Page) => page.getByRole('button', { name: 'Sign out', exact: true }).click();

test('no database exists before a session was used, and a sign-in alone creates none', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}/app`);
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  expect(await databases(page)).toEqual([]);
  // Nothing stored: signing out needs no question.
  await signOut(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  expect(await databases(page)).toEqual([]);
});

test('logout purges the database by default after confirmation', async ({ page }) => {
  await start(page);
  await signOut(page);
  const box = dialog(page);
  await expect(box).toBeVisible();
  expect(await databases(page)).toEqual(['dataworld:e2e-user']);
  await box.getByRole('button', { name: 'Sign out and remove data' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  await expect.poll(() => databases(page)).toEqual([]);
});

test('keeping the data seals it, and the same user finds it again', async ({ page }) => {
  await start(page);
  await signOut(page);
  await dialog(page)
    .getByRole('checkbox', { name: /Keep data on this device/ })
    .check();
  await dialog(page).getByRole('button', { name: 'Sign out and keep data' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  expect(await databases(page)).toEqual(['dataworld:e2e-user']);

  await hook(page, "login('e2e-user')");
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  await signOut(page);
  // The sealed database is there again for the same user (nothing was lost).
  await expect(dialog(page)).toBeVisible();
});

test('a non-empty outbox warns and offers a disabled Export backup', async ({ page }) => {
  await start(page, 2);
  await signOut(page);
  const box = dialog(page);
  await expect(box.getByText(/not synced to the cloud yet/)).toBeVisible();
  await expect(box.getByRole('button', { name: 'Export backup' })).toBeDisabled();
  await expect(
    box.getByText('Backups are exported one world at a time, not from here.'),
  ).toBeVisible();
  await box.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  expect(await databases(page)).toEqual(['dataworld:e2e-user']);
  await signOut(page);
  await dialog(page).getByRole('button', { name: 'Log out anyway' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  await expect.poll(() => databases(page)).toEqual([]);
});

test('with the cloud unreachable the default is keep, and purging needs a separate confirmation', async ({
  page,
  context,
}) => {
  await start(page);
  // The browser goes offline: the session becomes authenticated-offline (the cloud is unreachable).
  await context.setOffline(true);
  await expect.poll(() => hook(page, 'status()')).toBe('authenticated-offline');
  await signOut(page);
  const box = dialog(page);
  await expect(box.getByText(/cannot be downloaded again until the cloud returns/)).toBeVisible();
  await expect(box.getByRole('checkbox', { name: /Keep data on this device/ })).toBeChecked();
  await expect(box.getByRole('button', { name: 'Export backup' })).toBeDisabled();
  await box.getByRole('checkbox', { name: /Keep data on this device/ }).uncheck();
  const remove = box.getByRole('button', { name: 'Sign out and remove data' });
  await expect(remove).toBeDisabled();
  await box.getByRole('checkbox', { name: /I understand/ }).check();
  await remove.click();
  // Offline, the login page chunk is not fetchable in this test (no service worker), so check the
  // route and the storage instead of the heading.
  await expect(page).toHaveURL(/\/login\?next=/);
  await expect.poll(() => databases(page)).toEqual([]);
});

test('another user on the same browser sees only a neutral notice and can delete it', async ({
  page,
}) => {
  await start(page);
  await signOut(page);
  await dialog(page)
    .getByRole('checkbox', { name: /Keep data on this device/ })
    .check();
  await dialog(page).getByRole('button', { name: 'Sign out and keep data' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();

  await hook(page, "login('user-b')");
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Application' })
    .getByRole('link', { name: 'Account' })
    .click();
  const notice = page.getByText('Data from another account is stored on this device.');
  await expect(notice).toBeVisible();
  expect(await databases(page)).toEqual(['dataworld:e2e-user']);
  await page.getByRole('button', { name: 'Delete data from another account' }).click();
  await page.getByRole('button', { name: 'Confirm delete of the other account data' }).click();
  await expect(notice).toHaveCount(0);
  expect(await databases(page)).toEqual([]);
});
