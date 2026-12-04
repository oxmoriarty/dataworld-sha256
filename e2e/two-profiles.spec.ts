import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { createRecordInSavedCopy, startSignedIn } from './support/flows';
import { recordRequests } from './support/network';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Two profiles, one account (P13.2; R-16.3, design 13 "second profile sees data"). The e2e build
 * has one in-page fake project per tab, so two browser contexts cannot share a live backend. The
 * test moves the project the way a real account is shared: the first profile pushes, the rows of
 * its fake project are saved by the page the way a reload would save them (`pagehide` writes
 * them to `sessionStorage`), and the second profile, a new context with empty browser storage,
 * starts with that project already holding the rows. What the second profile shows can then only
 * have come from the account, by sync, and not from any copy on its own device.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

const STATE_KEY = '__dw_e2e_cloud_state__';

const cloudRows = (page: Page, table: string) =>
  page.evaluate(
    (t) =>
      (
        window as never as Record<string, { rows: (t: string) => unknown[] }>
      ).__DW_E2E_CLOUD__?.rows(t).length,
    table,
  );

/** The first profile's project as the page saves it when it is hidden or closed. */
async function exportProject(page: Page): Promise<string> {
  await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'));
  });
  const state = await page.evaluate((key) => window.sessionStorage.getItem(key), STATE_KEY);
  if (state === null) throw new Error('the first profile saved no project');
  return state;
}

async function secondProfile(
  browser: import('@playwright/test').Browser,
  project: string,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.addInitScript(
    ([key, state]) => {
      if (window.sessionStorage.getItem(key) === null) window.sessionStorage.setItem(key, state);
    },
    [STATE_KEY, project] as const,
  );
  await startSignedIn(page);
  return { context, page };
}

test('a second profile with empty storage sees the world, the scenario and the record of the first', async ({
  page,
  browser,
}) => {
  await startSignedIn(page);
  await recordRequests(page, site.origin);
  await createRecordInSavedCopy(page, site.origin);
  const hash = (await page.getByTestId('event-hash').first().textContent()) ?? '';
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await page.getByLabel('Find entity').fill('bs-02');
  await page.getByRole('checkbox', { name: /bs-02/ }).check();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  const scenarioName = await page.getByLabel('Scenario name').inputValue();
  await page.getByRole('button', { name: 'Save scenario' }).click();
  await expect(page.getByRole('button', { name: 'Scenario saved' })).toBeVisible();
  await expect(page.getByText(/Sync: synced/)).toBeVisible();
  await expect.poll(() => cloudRows(page, 'worlds')).toBe(1);
  await expect.poll(() => cloudRows(page, 'scenarios')).toBe(1);
  await expect.poll(() => cloudRows(page, 'provenance_events')).toBe(1);
  const project = await exportProject(page);

  const second = await secondProfile(browser, project);
  try {
    const other = second.page;
    await recordRequests(other, site.origin);
    // A new browser context has no storage at all. Its first sync downloads the account's data.
    await other.goto(`${site.origin}/app`);
    await expect(other.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    await expect(other.getByText(/Sync: synced/)).toBeVisible();
    await other.getByRole('button', { name: /^World:/ }).click();
    const list = other.getByRole('list', { name: 'Worlds' });
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText('Cloud: synced');
    await list.getByRole('button', { name: /./ }).first().click();

    // The world is complete on the second profile, and so are the scenario and the record.
    await other.getByRole('link', { name: 'Explorer', exact: true }).click();
    await expect(other.getByTestId('explorer-canvas').locator('.react-flow__node')).toHaveCount(45);
    await other.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
    await expect(other.getByTestId('saved-scenarios')).toContainText(scenarioName);
    await other.getByRole('link', { name: 'Provenance', exact: true }).click();
    await expect(other.getByTestId('event-hash')).toHaveText(hash);
    await expect(other.getByText('Pending sync')).toHaveCount(0);
  } finally {
    await second.context.close();
  }
});
