import { expect, type Page } from '@playwright/test';

/** Starts the e2e build already signed in as `userId` (the auth double). Call before `goto`. */
export async function startSignedIn(page: Page, userId = 'e2e-user'): Promise<void> {
  await page.addInitScript((id) => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = {
      state: 'authenticated',
      userId: id,
    };
  }, userId);
}

export const PASSWORD = 'correct horse battery staple';

/** Registers through the form, enters the code and logs in. The auth double accepts any code. */
export async function registerVerifyAndLogIn(
  page: Page,
  origin: string,
  email = 'ada@example.com',
): Promise<void> {
  await page.goto(`${origin}/register`);
  await page.getByLabel('Full name').fill('Ada Lovelace');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.getByRole('link', { name: 'Enter your verification code' }).click();
  await page.getByLabel('Verification code').fill('123456');
  await page.getByRole('button', { name: 'Verify email' }).click();
  await expect(page.getByText('Email verified. Log in to continue.')).toBeVisible();
  await logIn(page, email);
}

/** Fills the login form that is on screen and waits for the dashboard. */
export async function logIn(page: Page, email = 'ada@example.com'): Promise<void> {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
}

/**
 * Loads the bundled sample from the Import page (session only). With an origin it opens the page
 * by URL. With null it uses the navigation, which keeps a session that only lives in the page
 * (a page load ends the auth double's session unless the test started signed in).
 */
export async function loadSample(page: Page, origin: string | null): Promise<void> {
  if (origin === null) {
    await page
      .getByRole('navigation', { name: 'Application' })
      .getByRole('link', { name: 'Import', exact: true })
      .click();
  } else {
    await page.goto(`${origin}/app/import`);
  }
  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();
}

/** Saves a copy of the sample to the account, opens it and creates one dataset snapshot record. */
export async function createRecordInSavedCopy(page: Page, origin: string): Promise<void> {
  await loadSample(page, origin);
  await page.getByRole('button', { name: /^World:/ }).click();
  await page.getByRole('button', { name: 'Manage worlds' }).click();
  await page.getByRole('button', { name: 'Save a copy to my account' }).click();
  await expect(page.getByText(/A copy of the sample was saved on this device/)).toBeVisible();
  await page
    .getByRole('list', { name: 'Worlds' })
    .getByRole('button', { name: /Cloud: synced/ })
    .click();
  await page.getByRole('link', { name: 'Provenance', exact: true }).click();
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByTestId('event-card')).toHaveCount(1);
}

/** Runs the bs-02 disruption in the Scenario Lab (the sample world must be open). */
export async function runBs02(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await page.getByLabel('Find entity').fill('bs-02');
  await page.getByRole('checkbox', { name: /bs-02/ }).check();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await expect(page.getByTestId('result-summary')).toHaveText(
    '1 disrupted, 15 affected, 22 relationships affected.',
  );
}
