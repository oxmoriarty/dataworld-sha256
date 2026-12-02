import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Cross-tab sign-out (P15.6). Two pages of one browser context share a BroadcastChannel, so
 * signing out in one must send the other to login. Runs against the e2e build.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

async function signedInPage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}/app`);
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
}

test('signing out in one tab sends the other tab to login', async ({ context }) => {
  const a = await context.newPage();
  const b = await context.newPage();
  await signedInPage(a);
  await signedInPage(b);

  await a.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(a.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();

  await expect(b.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  expect(new URL(b.url()).pathname + new URL(b.url()).search).toBe(
    `/login?next=${encodeURIComponent('/app')}`,
  );
  await expect(b.getByRole('navigation', { name: 'Application' })).toHaveCount(0);
  // Not an expiry: the other tab was signed out by the user.
  await expect(b.getByText('Your session has expired')).toHaveCount(0);
});

test('the sign-out message carries no credentials', async ({ context }) => {
  const a = await context.newPage();
  const b = await context.newPage();
  await signedInPage(a);
  await b.goto(`${site.origin}/privacy`);
  const received = b.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const channel = new BroadcastChannel('dw-auth');
        channel.onmessage = (event: MessageEvent) => {
          resolve(JSON.stringify(event.data));
        };
        (window as unknown as Record<string, unknown>).__listening = true;
      }),
  );
  await b.waitForFunction(
    () => (window as unknown as Record<string, unknown>).__listening === true,
  );
  await a.getByRole('button', { name: 'Sign out', exact: true }).click();
  expect(await received).toBe('{"type":"signed_out"}');
});
