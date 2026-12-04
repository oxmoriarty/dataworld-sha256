import { expect, test } from '@playwright/test';
import { PASSWORD, registerVerifyAndLogIn } from './support/flows';
import { recordRequests } from './support/network';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Register, verify and log in through the real forms (P13.2; R-13.2, R-13.1). The e2e build swaps
 * the Supabase client for the auth double, which accepts any verification code and any password
 * that passes the form's own checks. What is tested here is the browser flow: the forms, the
 * hand-over between them, the guard, and that no request leaves the test site. The real Supabase
 * Auth behaviour is the live checklist (P15.9).
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

test('registers, verifies the email, logs in, and reaches the dashboard', async ({ page }) => {
  const traffic = await recordRequests(page, site.origin);
  await registerVerifyAndLogIn(page, site.origin);
  await expect(page.getByRole('navigation', { name: 'Application' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/app');
  expect(traffic.external).toEqual([]);
});

test('a registration the form rejects sends nothing and names the problem', async ({ page }) => {
  const traffic = await recordRequests(page, site.origin);
  await page.goto(`${site.origin}/register`);
  await page.getByLabel('Full name').fill('Ada Lovelace');
  await page.getByLabel('Email address').fill('ada@example.com');
  await page.getByLabel('Password', { exact: true }).fill('short');
  await page.getByLabel('Confirm password').fill('different');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Create an account' })).toBeVisible();
  await expect(page.getByText('The passwords do not match.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toHaveCount(0);
  expect(traffic.external).toEqual([]);
});

test('signing out and logging in again works, and a protected path returns to login first', async ({
  page,
}) => {
  await recordRequests(page, site.origin);
  await registerVerifyAndLogIn(page, site.origin);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();

  // With no session a protected path goes to login and keeps the return path.
  await page.goto(`${site.origin}/app/explorer`);
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('next')).toBe('/app/explorer');
  // Logging in returns to the path that was asked for.
  await page.getByLabel('Email address').fill('ada@example.com');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Explorer' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/app/explorer');
});

test('the login form says it needs a connection while the browser is offline', async ({
  page,
  context,
}) => {
  await recordRequests(page, site.origin);
  await page.goto(`${site.origin}/login`);
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  await context.setOffline(true);
  const button = page.getByRole('button', { name: 'Log in' });
  await expect(button).toBeDisabled();
  await expect(page.getByText('You are offline. Logging in needs a connection.')).toBeVisible();
  // Filling the form does not enable it: offline use never bypasses login (R-16.3 AC4).
  await page.getByLabel('Email address').fill('ada@example.com');
  await page.getByLabel('Password').fill(PASSWORD);
  await expect(button).toBeDisabled();
  await expect(page.getByRole('navigation', { name: 'Application' })).toHaveCount(0);
});
