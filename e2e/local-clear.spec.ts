import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * P17.4 follow-up. Clear local data with real tabs, and the discovery fallback for a browser
 * without `indexedDB.databases()`.
 *
 * Cloud mode is always on (design 16, item 1): worlds and layouts are saved to the cloud, so the
 * only data the app keeps in the user's database on this device is the import in progress. These
 * tests use that import draft as the local data to clear, and check that Clear local data never
 * touches the account (the cloud world stays). Runs against the e2e build (a FakeAuthService
 * replaces Supabase, a fake project replaces the cloud). Pages of one BrowserContext share the
 * storage of one browser profile, so two pages are two tabs of the same browser. Each tab has its
 * own fake cloud project.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

const ENTITIES = 'id,type,name\na,Supplier,Alpha\nb,Factory,Beta\n';
const RELATIONSHIPS = 'source id,destination id,relationship type\na,b,supplies\n';
const CLOUD_BADGE = 'Cloud: synced';
const RESTORED = /Your import in progress was restored/;
const BLOCKED = 'Another tab is still using this data. It will be cleared when that tab closes.';
const CLEARED = 'Local data on this device was cleared. Your cloud data was not changed.';
const dbName = (userId: string) => `dataworld:${userId}`;

async function signedIn(page: Page, userId: string, path: string) {
  await page.addInitScript((id) => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = {
      state: 'authenticated',
      userId: id,
    };
  }, userId);
  await page.goto(`${site.origin}${path}`);
}

/** Names of the databases of this origin, read from a page that may have its own list removed. */
const databases = (page: Page) =>
  page.evaluate(async () => {
    const w = window as unknown as { __realDatabases?: () => Promise<{ name?: string }[]> };
    const list = w.__realDatabases ? await w.__realDatabases() : await indexedDB.databases();
    return list.map((d) => d.name).sort();
  });

/** Record counts of every store of a user's database, or null when it does not exist. */
const storeCounts = (page: Page, name: string) =>
  page.evaluate(
    (n) =>
      new Promise<Record<string, number> | null>((resolve, reject) => {
        const w = window as unknown as { __realDatabases?: () => Promise<{ name?: string }[]> };
        void (w.__realDatabases ? w.__realDatabases() : indexedDB.databases()).then((list) => {
          if (!list.some((d) => d.name === n)) {
            resolve(null);
            return;
          }
          const open = indexedDB.open(n);
          open.onerror = () => {
            reject(new Error('open failed'));
          };
          open.onsuccess = () => {
            const db = open.result;
            const names = Array.from(db.objectStoreNames);
            const tx = db.transaction(names);
            const out: Record<string, number> = {};
            let left = names.length;
            for (const store of names) {
              const count = tx.objectStore(store).count();
              count.onsuccess = () => {
                out[store] = count.result;
                left -= 1;
                if (left === 0) {
                  db.close();
                  resolve(out);
                }
              };
            }
          };
        });
      }),
    name,
  );

async function chooseFiles(page: Page) {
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
}

/** Imports the two small CSV files through the real Import UI and confirms them. */
async function importWorld(page: Page, userId: string, name: string) {
  await signedIn(page, userId, '/app/import');
  await chooseFiles(page);
  await page.getByLabel('World name').fill(name);
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByRole('heading', { name: 'World created' })).toBeVisible();
}

/** Chooses the two files in the Import UI. The import in progress is saved in the user's database. */
async function startImportDraft(page: Page, userId: string, name: string) {
  await signedIn(page, userId, '/app/import');
  await chooseFiles(page);
  await page.getByLabel('World name').fill(name);
  await expect.poll(async () => (await storeCounts(page, dbName(userId)))?.importDraft).toBe(1);
}

async function openAccount(page: Page) {
  await page
    .getByRole('navigation', { name: 'Application' })
    .getByRole('link', { name: 'Account' })
    .click();
  await expect(page.getByRole('button', { name: 'Clear local data' })).toBeVisible();
}

async function clearLocalData(page: Page) {
  await page.getByRole('button', { name: 'Clear local data' }).click();
  await page.getByRole('button', { name: 'Confirm clear local data' }).click();
}

const status = (page: Page) => page.getByRole('status').filter({ hasText: /./ });

/** Drags the first node of the Explorer canvas, which stores a layout move for the draft. */
async function moveANode(page: Page) {
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(2);
  await canvas.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  // The node nearest the middle of the canvas is the one that is surely in view.
  const area = await canvas.boundingBox();
  if (!area) throw new Error('canvas has no box');
  let box: { x: number; y: number; width: number; height: number } | null = null;
  let best = Number.POSITIVE_INFINITY;
  const nodes = canvas.locator('.react-flow__node');
  for (let i = 0; i < (await nodes.count()); i++) {
    const b = await nodes.nth(i).boundingBox();
    if (!b) continue;
    const d = Math.hypot(
      b.x + b.width / 2 - (area.x + area.width / 2),
      b.y + b.height / 2 - (area.y + area.height / 2),
    );
    if (d < best) {
      best = d;
      box = b;
    }
  }
  if (!box) throw new Error('no node has a box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 30, { steps: 4 });
  await page.mouse.move(x + 90, y + 60, { steps: 4 });
  await page.mouse.up();
  await expect(canvas).toHaveAttribute('data-moved-nodes', '1');
}

/** A raw connection that ignores `versionchange`, as a stuck holder. Test-only, in the page. */
const holdConnection = (page: Page, name: string) =>
  page.evaluate(
    (n) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(n);
        open.onerror = () => {
          reject(new Error('open failed'));
        };
        open.onsuccess = () => {
          (window as unknown as Record<string, unknown>).__held = open.result;
          resolve();
        };
      }),
    name,
  );
const releaseConnection = (page: Page) =>
  page.evaluate(() => {
    ((window as unknown as Record<string, unknown>).__held as IDBDatabase).close();
  });

/** Starts user B in its own page (same browser profile), leaves an import in progress, and closes that page. */
async function prepareUserB(context: BrowserContext) {
  const pageB = await context.newPage();
  await startImportDraft(pageB, 'user-b', 'B draft');
  await expect.poll(() => databases(pageB)).toEqual([dbName('user-b')]);
  await pageB.close();
}

test('Clear local data removes the import in progress, keeps the cloud world and layout, and leaves user B alone', async ({
  page,
  context,
}) => {
  await prepareUserB(context);
  await page.goto(`${site.origin}/login`);
  const bBefore = await storeCounts(page, dbName('user-b'));
  expect(bBefore?.importDraft).toBe(1);

  // User A imports a world through the real UI (saved on this device, then synced to the cloud)
  // and moves a node. Wait until the queue has been pushed, so the cloud holds both.
  await importWorld(page, 'user-a', 'A world');
  await moveANode(page);
  await expect(page.getByText(/Sync: synced/)).toBeVisible();
  // An import in progress is left behind: pick files again and do not confirm.
  await page.getByRole('link', { name: 'Import', exact: true }).click();
  await chooseFiles(page);
  await expect.poll(async () => (await storeCounts(page, dbName('user-a')))?.importDraft).toBe(1);
  const before = await storeCounts(page, dbName('user-a'));
  // The world, its entities and its layout are kept on this device as well as in the cloud.
  expect(before?.worlds).toBe(1);
  expect(before?.entities).toBeGreaterThan(0);
  expect(before?.relationships).toBeGreaterThan(0);
  expect(before?.layouts).toBe(1);
  expect(before?.scenarios).toBe(0);
  expect(await databases(page)).toEqual([dbName('user-a'), dbName('user-b')]);
  await page.getByRole('button', { name: /^World:/ }).click();
  await expect(page.getByRole('list', { name: 'Worlds' })).toContainText('A world');
  await expect(page.getByRole('list', { name: 'Worlds' })).toContainText(CLOUD_BADGE);
  await page.keyboard.press('Escape');

  await openAccount(page);
  // User B is only mentioned in the neutral notice, with no name.
  await expect(page.getByText('Data from another account is stored on this device.')).toBeVisible();
  await clearLocalData(page);
  await expect(status(page).filter({ hasText: CLEARED })).toBeVisible();

  // A's database, with every store in it, is gone. B's is untouched, record for record.
  expect(await databases(page)).toEqual([dbName('user-b')]);
  expect(await storeCounts(page, dbName('user-a'))).toBeNull();
  expect(await storeCounts(page, dbName('user-b'))).toEqual(bBefore);

  // Nothing is downloaded again at once: the device was emptied on purpose. After a reload the
  // sync brings the cloud world back with its saved layout (Clear local data did not change the
  // cloud), and no import in progress comes back for A.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Clear local data' })).toBeVisible();
  await expect.poll(() => databases(page)).toEqual([dbName('user-a'), dbName('user-b')]);
  expect((await storeCounts(page, dbName('user-a')))?.importDraft).toBe(0);
  await page.getByRole('link', { name: 'Import', exact: true }).click();
  await expect(page.getByText(RESTORED)).toHaveCount(0);
  await page.getByRole('button', { name: /^World:/ }).click();
  await expect(page.getByRole('list', { name: 'Worlds' })).toContainText('A world');
  await page
    .getByRole('list', { name: 'Worlds' })
    .getByRole('button', { name: /A world/ })
    .click();
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(page.getByTestId('explorer-canvas')).toHaveAttribute('data-moved-nodes', '1');

  // User B signs in again in a new page and still has the import in progress.
  const pageB = await context.newPage();
  await signedIn(pageB, 'user-b', '/app/import');
  await expect(pageB.getByText(RESTORED)).toBeVisible();
  await expect(pageB.getByLabel('World name')).toHaveValue('B draft');
  // B's own sync stores a "last synced" time in B's meta store. Nothing else changed.
  const bAfter = await storeCounts(pageB, dbName('user-b'));
  expect({ ...bAfter, meta: 0 }).toEqual({ ...bBefore, meta: 0 });
});

test('a second app tab never blocks Clear local data: it closes its connection when asked', async ({
  page,
  context,
}) => {
  // Tab A and tab B are both the same signed-in user, and tab B has the database open (it reads
  // the import in progress that tab A saved).
  await startImportDraft(page, 'user-a', 'Shared draft');
  const tabB = await context.newPage();
  await signedIn(tabB, 'user-a', '/app/import');
  await expect(tabB.getByText(RESTORED)).toBeVisible();

  await openAccount(page);
  await clearLocalData(page);
  // The app tab answers `versionchange` by closing, so the delete is not blocked.
  await expect(status(page).filter({ hasText: CLEARED })).toBeVisible();
  await expect(page.getByText(BLOCKED)).toHaveCount(0);
  await expect.poll(() => databases(page)).toEqual([]);

  // Tab B was not left holding a dead handle: a later save in tab B opens a fresh database.
  await tabB.getByRole('link', { name: 'Import', exact: true }).click();
  await chooseFiles(tabB);
  await expect.poll(async () => (await storeCounts(tabB, dbName('user-a')))?.importDraft).toBe(1);
});

test('another tab clearing the local data resets this tab, says so, and leaves no orphan layout', async ({
  page,
  context,
}) => {
  const NOTICE = 'Local data on this device was cleared in another tab.';
  // Tab A leaves an import in progress. Tab B (same user) restores it, loads the sample (session
  // only) and shows it in the Explorer.
  await startImportDraft(page, 'user-a', 'Shared draft');
  const tabB = await context.newPage();
  await signedIn(tabB, 'user-a', '/app/import');
  await expect(tabB.getByText(RESTORED)).toBeVisible();
  await tabB.getByRole('button', { name: /Load sample/ }).click();
  await expect(tabB.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();
  await tabB.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(tabB.getByTestId('explorer-canvas').locator('.react-flow__node')).toHaveCount(45);
  await expect(tabB.getByText(NOTICE)).toHaveCount(0);

  // Tab A clears. It is the tab that cleared, so it never shows the "another tab" notice.
  await openAccount(page);
  await clearLocalData(page);
  await expect(status(page).filter({ hasText: CLEARED })).toBeVisible();
  await expect.poll(() => databases(page)).toEqual([]);
  await expect(page.getByText(NOTICE)).toHaveCount(0);

  // Tab B says so, on a protected page, and has dropped everything held in memory, the sample
  // included.
  await expect(status(tabB).filter({ hasText: NOTICE })).toBeVisible();
  await expect(tabB.getByTestId('explorer-canvas')).toHaveCount(0);
  await expect(tabB.getByText(/No world selected/)).toBeVisible();
  await expect(tabB.getByRole('button', { name: /^World: none selected/ })).toBeDisabled();
  // No node is left to move, so no layout can be written for the dropped world.
  expect(await tabB.locator('.react-flow__node').count()).toBe(0);
  await tabB.waitForTimeout(500);
  expect(await databases(tabB)).toEqual([]);
  expect(await storeCounts(tabB, dbName('user-a'))).toBeNull();

  // The notice can be dismissed, and a reload shows no import in progress.
  await tabB.getByRole('button', { name: 'Dismiss' }).click();
  await expect(tabB.getByText(NOTICE)).toHaveCount(0);
  await tabB.reload();
  await expect(tabB.getByRole('button', { name: /^World: none selected/ })).toBeDisabled();
  await expect(tabB.getByText(RESTORED)).toHaveCount(0);
  expect(await databases(tabB)).toEqual([]);
});

test('a holder that does not close blocks the delete: the UI says so, never claims success, and completes when it closes', async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    const calls: string[] = [];
    (window as unknown as { __calls: string[] }).__calls = calls;
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name: string, version?: number) => {
      calls.push(`open:${name}`);
      return open(name, version);
    };
  });
  await startImportDraft(page, 'user-a', 'Held draft');
  const holder = await context.newPage();
  await holder.goto(`${site.origin}/login`);
  await holdConnection(holder, dbName('user-a'));

  await openAccount(page);
  await page.evaluate(() => {
    (window as unknown as { __calls: string[] }).__calls.length = 0;
  });
  await clearLocalData(page);
  await expect(status(page).filter({ hasText: BLOCKED })).toBeVisible();
  await expect(page.getByText(CLEARED)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Clear local data' })).toBeDisabled();
  expect(await databases(page)).toEqual([dbName('user-a')]);

  // While the delete is queued this tab opens nothing, so it cannot keep the delete waiting.
  expect(
    (await page.evaluate(() => (window as unknown as { __calls: string[] }).__calls)).filter((c) =>
      c.startsWith('open:'),
    ),
  ).toEqual([]);

  await releaseConnection(holder);
  await expect(status(page).filter({ hasText: CLEARED })).toBeVisible();
  await expect(page.getByText(BLOCKED)).toHaveCount(0);
  expect(await databases(page)).toEqual([]);
  await expect(page.getByRole('button', { name: 'Clear local data' })).toBeEnabled();

  // The data is gone for good: nothing comes back from a reload.
  await page.reload();
  await page.getByRole('link', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('button', { name: /^World: none selected/ })).toBeDisabled();
  expect(await databases(page)).toEqual([]);
});

test.describe('discovery without indexedDB.databases() (simulated older browser)', () => {
  /**
   * SIMULATED: Chromium has `databases()`. This init script removes it before the app starts, the
   * way an older browser lacks it, and keeps the real function as `__realDatabases` so the test
   * itself can still list what exists. It proves the fallback; it is not a real older browser.
   */
  async function withoutDatabases(page: Page) {
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__realDatabases = IDBFactory.prototype.databases.bind(indexedDB);
      Object.defineProperty(IDBFactory.prototype, 'databases', { value: undefined });
    });
  }

  test('an import in progress survives a reload, and viewing creates no database', async ({
    page,
  }) => {
    await withoutDatabases(page);
    await startImportDraft(page, 'user-a', 'Fallback draft');
    expect(await page.evaluate(() => typeof indexedDB.databases)).toBe('undefined');
    expect(await databases(page)).toEqual([dbName('user-a')]);

    await page.reload();
    await expect(page.getByText(RESTORED)).toBeVisible();
    await expect(page.getByLabel('World name')).toHaveValue('Fallback draft');

    // The account page says what this browser cannot do, and the own data can still be cleared.
    await openAccount(page);
    await expect(page.getByText(/cannot list the local data of other accounts/)).toBeVisible();
    await clearLocalData(page);
    await expect(status(page).filter({ hasText: CLEARED })).toBeVisible();
    expect(await databases(page)).toEqual([]);
  });

  test('a user with no database gets none from looking around', async ({ page }) => {
    await withoutDatabases(page);
    await signedIn(page, 'user-c', '/app');
    for (const path of ['/app/import', '/app/explorer', '/app/scenarios', '/app/account']) {
      await page.getByRole('navigation', { name: 'Application' }).waitFor();
      await page.goto(`${site.origin}${path}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }
    expect(await databases(page)).toEqual([]);
  });

  test('another user data is neither opened nor shown, and the limitation is stated', async ({
    page,
    context,
  }) => {
    await prepareUserB(context);
    await withoutDatabases(page);
    await signedIn(page, 'user-a', '/app/account');
    await expect(page.getByText(/cannot list the local data of other accounts/)).toBeVisible();
    await expect(page.getByText('Data from another account is stored on this device.')).toHaveCount(
      0,
    );
    expect(await databases(page)).toEqual([dbName('user-b')]);
  });
});
