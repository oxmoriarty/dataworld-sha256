import { expect, test } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/** Inspector follows Explorer selection and relationship rows (P6.1). */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

test('node click opens the inspector and a relationship row selects the other entity', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}/app/import`);
  await page.getByRole('button', { name: /Load sample/ }).click();
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);

  await canvas.locator('.react-flow__node').first().click();
  const inspector = page.getByTestId('inspector');
  const first = await inspector.getAttribute('data-entity-key');
  expect(first).toBeTruthy();

  const row = inspector
    .getByRole('list', { name: 'Connected entities' })
    .getByRole('button')
    .first();
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(inspector).not.toHaveAttribute('data-entity-key', first ?? '');
  await expect(inspector.getByRole('heading', { level: 3 })).toBeFocused();
  await expect(canvas).toHaveAttribute(
    'data-selected-key',
    (await inspector.getAttribute('data-entity-key')) ?? '',
  );
});
