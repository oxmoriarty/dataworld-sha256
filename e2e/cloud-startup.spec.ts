import { expect, test } from '@playwright/test';
import { startSite, type TestSite } from './support/server';

/**
 * Startup of the production build (cloud mode is always on, design 16 item 1). The app waits for
 * the cloud code chunk before it mounts. A slow network must not show a blank page, and a chunk
 * that cannot be loaded must show a notice instead of silently falling back to device storage.
 * The service worker is blocked so the routes below see every request.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite();
});
test.afterEach(async () => {
  await site.close();
});

const CLOUD_CHUNK = '**/assets/buildAppCloud-*.js';

test('a slow cloud chunk shows a loading placeholder instead of a blank page, then the app', async ({
  page,
}) => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(CLOUD_CHUNK, async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(`${site.origin}/`);
  await expect(page.getByRole('status').filter({ hasText: 'Loading Data World' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(0);
  release();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('Loading Data World')).toHaveCount(0);
  await expect(page.getByText(/Cloud storage could not be loaded/)).toHaveCount(0);
});

test('a cloud chunk that fails to load shows a notice, turns sign-in off and saves nothing locally', async ({
  page,
}) => {
  await page.route(CLOUD_CHUNK, (route) => route.abort());
  await page.goto(`${site.origin}/login`);
  const notice = page.getByRole('alert').filter({ hasText: 'Cloud storage could not be loaded' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Nothing is saved on this device instead');
  await expect(notice.getByRole('button', { name: 'Reload' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  expect(await page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
});
