import { expect, test, type Locator, type Page } from '@playwright/test';
import { seriousAxeViolations } from './support/axe';
import { PASSWORD } from './support/flows';
import { recordRequests } from './support/network';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * A whole first session with the keyboard only (P13.2; R-1.5): log in, skip to the content,
 * navigate, load the sample, run a scenario, and open the report. No test step clicks. Each
 * control is reached by Tab (or Shift+Tab) and operated with Enter, Space or typing. At each stop
 * the focused element must have a visible indicator, and each page must have no serious or
 * critical axe violation. Choosing a file in the browser's file dialog cannot be driven from the
 * keyboard in a test, so the import step uses the bundled sample.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

/** Presses Tab (then Shift+Tab, for controls before the current position) until `target` has focus. */
async function reach(page: Page, target: Locator): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let step = 0; step < 80; step += 1) {
      if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) {
        return;
      }
      await page.keyboard.press(key);
    }
  }
  throw new Error(`the keyboard could not reach ${String(target)}`);
}

/** The focused element draws an outline or a shadow, so a keyboard user can see where they are. */
async function expectVisibleFocus(target: Locator): Promise<void> {
  const visible = await target.evaluate((el) => {
    const style = getComputedStyle(el);
    const outline = style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
    return outline || style.boxShadow !== 'none';
  });
  expect(visible, 'the focused control has no visible focus indicator').toBe(true);
}

async function focusAndPress(page: Page, target: Locator, key: string): Promise<void> {
  await reach(page, target);
  await expectVisibleFocus(target);
  await page.keyboard.press(key);
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Application' });

test('log in, load the sample, run a scenario and read the report without a pointer', async ({
  page,
}) => {
  const traffic = await recordRequests(page, site.origin);
  await page.goto(`${site.origin}/login`);
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  expect(await seriousAxeViolations(page)).toEqual([]);

  // The form is filled by typing, and submitted with Enter.
  const email = page.getByLabel('Email address');
  await reach(page, email);
  await expectVisibleFocus(email);
  await page.keyboard.type('ada@example.com');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Password')).toBeFocused();
  await expectVisibleFocus(page.getByLabel('Password'));
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  expect(await seriousAxeViolations(page)).toEqual([]);

  // The first stop of the keyboard is the skip link, and it moves focus to the content.
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skip).toBeFocused();
  await expectVisibleFocus(skip);
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();

  // Navigation by keyboard.
  await focusAndPress(page, nav(page).getByRole('link', { name: 'Import', exact: true }), 'Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  expect(await seriousAxeViolations(page)).toEqual([]);

  await focusAndPress(page, page.getByRole('button', { name: /Load sample/ }), 'Enter');
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();

  await focusAndPress(
    page,
    nav(page).getByRole('link', { name: 'Scenario Lab', exact: true }),
    'Enter',
  );
  await expect(page.getByRole('heading', { level: 1, name: 'Scenario Lab' })).toBeVisible();
  const find = page.getByLabel('Find entity');
  await reach(page, find);
  await expectVisibleFocus(find);
  await page.keyboard.type('bs-02');
  await focusAndPress(page, page.getByRole('checkbox', { name: /bs-02/ }), 'Space');
  await expect(page.getByRole('checkbox', { name: /bs-02/ })).toBeChecked();
  await focusAndPress(page, page.getByRole('button', { name: 'Run scenario' }), 'Enter');
  await expect(page.getByTestId('result-summary')).toHaveText(
    '1 disrupted, 15 affected, 22 relationships affected.',
  );
  expect(await seriousAxeViolations(page)).toEqual([]);

  await focusAndPress(page, nav(page).getByRole('link', { name: 'Reports', exact: true }), 'Enter');
  await expect(page.getByTestId('report')).toBeVisible();
  expect(await seriousAxeViolations(page)).toEqual([]);

  expect(traffic.external).toEqual([]);
});
