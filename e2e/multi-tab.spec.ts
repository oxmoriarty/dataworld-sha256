import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Multi-tab coordination (P17.17, R-17.7). Two pages of one browser context share the Web Locks
 * and the BroadcastChannel of the origin, and the user's IndexedDB database.
 *
 * Limit of the e2e build: its fake cloud project lives inside each page (kept per tab in
 * `sessionStorage`), so two tabs never share one project. A write that tab B queues and tab A
 * (the leader) sends therefore lands in A's project, and B's own project stays empty. That is what
 * these tests use as the sign of "who sent it". Duplicate-free hand-over against one shared
 * project is covered in Vitest (`src/state/stage6Acceptance.test.ts`).
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

const LOCK = 'dw-sync-leader:e2e-user';
const ENTITIES = 'id,type,name\na,Supplier,Alpha\nb,Factory,Beta\n';
const RELATIONSHIPS = 'source id,destination id,relationship type\na,b,supplies\n';

async function signedIn(page: Page, path: string): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}${path}`);
}

/** How many tabs hold and wait for the user's sync lock (the lock table is shared by the origin). */
const lockState = (page: Page) =>
  page.evaluate(async (name) => {
    const state = await navigator.locks.query();
    return {
      held: (state.held ?? []).filter((l) => l.name === name).length,
      pending: (state.pending ?? []).filter((l) => l.name === name).length,
    };
  }, LOCK);

interface Call {
  operation: string;
  table: string;
}
const cloudCalls = (page: Page) =>
  page.evaluate(
    () =>
      (window as never as Record<string, { calls: () => Call[] }>).__DW_E2E_CLOUD__?.calls() ?? [],
  );
const writesOf = async (page: Page) =>
  (await cloudCalls(page)).filter((c) => c.operation !== 'select').length;
const worldRows = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as never as Record<string, { rows: (t: string) => unknown[] }>
      ).__DW_E2E_CLOUD__?.rows('worlds').length,
  );

async function importWorld(page: Page, name: string): Promise<void> {
  await page.getByLabel('Entities file (CSV)').setInputFiles({
    name: 'entities.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(ENTITIES),
  });
  await page.getByLabel('Relationships file (CSV)').setInputFiles({
    name: 'relationships.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(RELATIONSHIPS),
  });
  const buttons = page.getByRole('button', { name: 'Use suggested mapping' });
  await expect(buttons).toHaveCount(2);
  await buttons.nth(0).click();
  await buttons.nth(1).click();
  await page.getByLabel('World name').fill(name);
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByRole('heading', { name: 'World created' })).toBeVisible();
}

test('one tab holds the sync lock and the second waits for it', async ({ context }) => {
  const a = await context.newPage();
  await signedIn(a, '/app/import');
  await expect(a.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  await expect.poll(() => lockState(a)).toEqual({ held: 1, pending: 0 });

  const b = await context.newPage();
  await signedIn(b, '/app/import');
  await expect(b.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  await expect.poll(() => lockState(b)).toEqual({ held: 1, pending: 1 });
});

test('a world saved in the second tab is sent by the first tab, and both tabs show it synced', async ({
  context,
}) => {
  const a = await context.newPage();
  await signedIn(a, '/app/import');
  await expect(a.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  const b = await context.newPage();
  await signedIn(b, '/app/import');
  await expect(b.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  await expect.poll(() => lockState(b)).toEqual({ held: 1, pending: 1 });

  await importWorld(b, 'Two tab world');

  // The leader sent it, into its own project. The follower sent nothing.
  await expect.poll(() => worldRows(a)).toBe(1);
  expect(await worldRows(b)).toBe(0);
  expect(await writesOf(b)).toBe(0);
  expect(await writesOf(a)).toBeGreaterThan(0);
  // The follower refreshed its view after the leader finished.
  await expect(b.getByText('Sync: synced')).toBeVisible();
  await expect(a.getByText('Sync: synced')).toBeVisible();
});

test('"Sync now" in the second tab is run by the first tab', async ({ context }) => {
  const a = await context.newPage();
  await signedIn(a, '/app/import');
  await expect(a.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  const b = await context.newPage();
  await signedIn(b, '/app/import');
  await expect(b.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  await expect.poll(() => lockState(b)).toEqual({ held: 1, pending: 1 });

  const before = { a: (await cloudCalls(a)).length, b: (await cloudCalls(b)).length };
  await b.getByRole('button', { name: 'Sync now' }).click();
  await expect.poll(async () => (await cloudCalls(a)).length).toBeGreaterThan(before.a);
  expect((await cloudCalls(b)).length).toBe(before.b);
});

test('closing the first tab hands the lock to the second, which then sends its own saves', async ({
  context,
}) => {
  const a = await context.newPage();
  await signedIn(a, '/app/import');
  await expect(a.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  const b = await context.newPage();
  await signedIn(b, '/app/import');
  await expect(b.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  await expect.poll(() => lockState(b)).toEqual({ held: 1, pending: 1 });

  await a.close();
  await expect.poll(() => lockState(b)).toEqual({ held: 1, pending: 0 });

  await importWorld(b, 'After hand-over');
  await expect.poll(() => worldRows(b)).toBe(1);
  await expect(b.getByText('Sync: synced')).toBeVisible();
});

test('a tab that signs out gives the lock to nobody and the other tab goes to login', async ({
  context,
}) => {
  const a = await context.newPage();
  await signedIn(a, '/app/import');
  await expect(a.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  const b = await context.newPage();
  await signedIn(b, '/app/import');
  await expect(b.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  await expect.poll(() => lockState(b)).toEqual({ held: 1, pending: 1 });

  await a.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(a.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  await expect(b.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  // Neither tab acts for the user any more: nobody holds or waits for the lock.
  await expect.poll(() => lockState(a)).toEqual({ held: 0, pending: 0 });
});
