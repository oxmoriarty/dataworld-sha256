import { expect, test, type ConsoleMessage } from '@playwright/test';
import { loadSample, registerVerifyAndLogIn, runBs02 } from './support/flows';
import { recordRequests } from './support/network';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * The first-use flow with every request recorded (P13.2; R-1.1, R-13.2): register, log in, load the
 * bundled sample, explore it, run a scenario, read the report, and visit the other views. The
 * recorder answers nothing from outside the test site: any other host would be aborted and listed.
 * The e2e build has no Supabase client, so the only network the app can use is the test site
 * itself. R-1.1 says that graph, simulation and report need no connection, so the assertions
 * are that exploring, simulating and reporting add no request of any kind.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

test('register, load the sample, explore, simulate and report with only the test site contacted', async ({
  page,
}) => {
  const traffic = await recordRequests(page, site.origin);
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message: ConsoleMessage) => {
    if (message.type() === 'error') problems.push(message.text());
  });

  await registerVerifyAndLogIn(page, site.origin);
  await loadSample(page, null);

  // From here on the sample is in memory. Count requests from this point.
  const before = traffic.site.length;
  const explorerNodes = page.getByTestId('explorer-canvas').locator('.react-flow__node');
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(explorerNodes).toHaveCount(45);
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();

  await runBs02(page);
  await page.getByRole('link', { name: 'Reports', exact: true }).click();
  await expect(page.getByTestId('report')).toBeVisible();
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(explorerNodes).toHaveCount(45);

  // The route code of a view loads once from the test site (JS and CSS chunks). Nothing else is
  // fetched while the sample is explored, simulated and reported: no data file, no API call.
  const after = traffic.site.slice(before);
  for (const path of after) {
    expect(path, 'a request that is not a built asset').toMatch(/^\/assets\/[\w.-]+\.(js|css)$/);
  }

  // Over the whole flow.
  expect(traffic.external).toEqual([]);
  expect(traffic.dataEndpoints).toEqual([]);
  expect(traffic.rpc).toEqual([]);
  const sampleFiles = traffic.site.filter((p) => p.endsWith('.csv'));
  expect(sampleFiles.sort()).toEqual(
    ['/samples/entities.csv', '/samples/relationships.csv'].sort(),
  );
  expect(problems).toEqual([]);
});
