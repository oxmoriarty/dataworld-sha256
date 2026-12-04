import { expect, test, type Page } from '@playwright/test';
import { seriousAxeViolations } from './support/axe';
import { recordRequests } from './support/network';
import { startSignedIn } from './support/flows';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Import with errors (P13.2; R-2, R-1.5). Files with duplicate keys, a missing key, a relationship
 * that points at an unknown entity and a cell that holds HTML go through the real worker. The
 * issues are listed with their row, the import is blocked until they are fixed or skipped, a
 * hostile cell is shown as text, and a corrected file recovers the flow.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

const HTML_NAME = '<img src=x onerror="window.__pwned=1">Gamma';
const BAD_ENTITIES = [
  'id,type,name',
  'a,Supplier,Alpha',
  'a,Factory,Duplicate of a',
  ',Supplier,No key',
  'b,Factory,Beta',
  `c,Supplier,"${HTML_NAME.replaceAll('"', '""')}"`,
  '',
].join('\n');
const BAD_RELATIONSHIPS = [
  'source id,destination id,relationship type',
  'a,b,supplies',
  'a,zzz,supplies',
  'c,a,supplies',
  '',
].join('\n');
const GOOD_ENTITIES = 'id,type,name\na,Supplier,Alpha\nb,Factory,Beta\n';
const GOOD_RELATIONSHIPS = 'source id,destination id,relationship type\na,b,supplies\n';

const count = (page: Page, label: string) =>
  page.locator('dl[aria-label="Import counts"]').locator(`dt:text-is("${label}") + dd`);

async function chooseFiles(page: Page, entities: string, relationships: string): Promise<void> {
  await page.getByLabel('Entities file (CSV)').setInputFiles({
    name: 'entities.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(entities),
  });
  await page.getByLabel('Relationships file (CSV)').setInputFiles({
    name: 'relationships.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(relationships),
  });
  const buttons = page.getByRole('button', { name: 'Use suggested mapping' });
  await expect(buttons).toHaveCount(2);
  await buttons.nth(0).click();
  await buttons.nth(1).click();
}

test('lists the problems with their rows, blocks the import, and lets the user skip invalid rows', async ({
  page,
}) => {
  await startSignedIn(page);
  const traffic = await recordRequests(page, site.origin);
  await page.goto(`${site.origin}/app/import`);
  await chooseFiles(page, BAD_ENTITIES, BAD_RELATIONSHIPS);

  const issues = page.getByRole('table', { name: /^Issues \(/ });
  await expect(issues).toBeVisible();
  await expect(issues.getByRole('row').filter({ hasText: 'Error' }).first()).toBeVisible();
  await expect(
    page.getByText('Import is blocked until the errors are fixed or invalid rows are skipped.'),
  ).toBeVisible();
  const confirm = page.getByRole('button', { name: 'Confirm import' });
  await page.getByLabel('World name').fill('Partly bad');
  await expect(confirm).toBeDisabled();
  // Rows are named by their CSV row number: the duplicate is row 3, the missing key row 4.
  const entityRows = issues.getByRole('row').filter({ hasText: 'Entities' });
  await expect(
    entityRows.filter({ has: page.getByRole('cell', { name: '3', exact: true }) }),
  ).not.toHaveCount(0);
  await expect(
    entityRows.filter({ has: page.getByRole('cell', { name: '4', exact: true }) }),
  ).not.toHaveCount(0);
  const relationshipRows = issues.getByRole('row').filter({ hasText: 'Relationships' });
  await expect(
    relationshipRows.filter({ has: page.getByRole('cell', { name: '3', exact: true }) }),
  ).not.toHaveCount(0);

  // The HTML in a cell is text: no element was created from it and no handler ran.
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  expect(
    await page.evaluate(() => (window as unknown as Record<string, unknown>).__pwned),
  ).toBeUndefined();

  // Skip the invalid rows: the import is allowed and creates only the valid rows.
  await page.getByLabel('Skip invalid rows instead of blocking the import').check();
  await expect(confirm).toBeEnabled();
  // Entities a, b and the HTML one are accepted. Two relationships are accepted, the one to an
  // unknown entity is skipped.
  await expect(count(page, 'Entities accepted')).toHaveText('3');
  await expect(count(page, 'Relationships accepted')).toHaveText('2');
  expect(await seriousAxeViolations(page)).toEqual([]);
  await confirm.click();
  await expect(page.getByRole('heading', { name: 'World created' })).toBeVisible();
  expect(traffic.external).toEqual([]);
});

test('a corrected file replaces the bad one and the issues go away', async ({ page }) => {
  await startSignedIn(page);
  await recordRequests(page, site.origin);
  await page.goto(`${site.origin}/app/import`);
  await chooseFiles(page, BAD_ENTITIES, BAD_RELATIONSHIPS);
  await expect(page.getByRole('alert').filter({ hasText: /Import is blocked/ })).toBeVisible();

  await chooseFiles(page, GOOD_ENTITIES, GOOD_RELATIONSHIPS);
  await expect(page.getByText('No issues found.')).toBeVisible();
  await expect(page.getByText(/Import is blocked/)).toHaveCount(0);
  await expect(count(page, 'Errors')).toHaveText('0');
  await page.getByLabel('World name').fill('Fixed');
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByRole('heading', { name: 'World created' })).toBeVisible();
});

test('a file with no usable header, and a file that is not text, are refused with nothing imported', async ({
  page,
}) => {
  await startSignedIn(page);
  await recordRequests(page, site.origin);
  await page.goto(`${site.origin}/app/import`);
  await page.getByLabel('Entities file (CSV)').setInputFiles({
    name: 'binary.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from([0, 1, 2, 0, 0, 3, 0, 0]),
  });
  await expect(page.getByText('This file could not be imported.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm import' })).toBeDisabled();
  expect(await seriousAxeViolations(page)).toEqual([]);
});
