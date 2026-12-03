import { expect, test, type Locator, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * The import in progress (P17.3) and where worlds are saved. Cloud mode is always on (design 16,
 * item 1), so a world created in the UI is saved to the cloud and not on this device; only the
 * import in progress (and its restore after a reload) uses the per-user IndexedDB database. The e2e
 * build keeps the same user id ("e2e-user") across reloads, so the same database opens again, and
 * its fake cloud project is kept for the tab across a reload. The spec keeps its P17.3 name.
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
const DRAFT_BADGE = 'Local draft: on this device, not in the cloud';
const DB = 'dataworld:e2e-user';

async function signedIn(page: Page, path: string) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__DW_E2E_INIT__ = { state: 'authenticated' };
  });
  await page.goto(`${site.origin}${path}`);
}

const databases = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));

/** The saved import in progress, read straight from the user's database. Null when there is none. */
const importDraft = (page: Page) =>
  page.evaluate(
    (name) =>
      new Promise<unknown>((resolve, reject) => {
        void indexedDB.databases().then((list) => {
          if (!list.some((d) => d.name === name)) {
            resolve(null);
            return;
          }
          const open = indexedDB.open(name);
          open.onerror = () => {
            reject(new Error('open failed'));
          };
          open.onsuccess = () => {
            const db = open.result;
            const get = db.transaction('importDraft').objectStore('importDraft').get('current');
            get.onsuccess = () => {
              db.close();
              resolve(get.result ?? null);
            };
          };
        });
      }),
    DB,
  );

/** How many nodes have a stored position in the cloud (the fake project of the e2e build). */
const storedMoves = (page: Page) =>
  page.evaluate(() => {
    const hook = (window as unknown as Record<string, { rows: (t: string) => unknown[] }>)
      .__DW_E2E_CLOUD__;
    const rows = hook?.rows('world_layouts') as { positions?: Record<string, unknown> }[];
    return rows.reduce((n, r) => n + Object.keys(r.positions ?? {}).length, 0);
  });

/** Worlds in the user's database on this device (always 0 in cloud mode). */
const localWorlds = (page: Page) =>
  page.evaluate(
    (name) =>
      new Promise<number>((resolve, reject) => {
        void indexedDB.databases().then((list) => {
          if (!list.some((d) => d.name === name)) {
            resolve(0);
            return;
          }
          const open = indexedDB.open(name);
          open.onerror = () => {
            reject(new Error('open failed'));
          };
          open.onsuccess = () => {
            const db = open.result;
            const count = db.transaction('worlds').objectStore('worlds').count();
            count.onsuccess = () => {
              db.close();
              resolve(count.result);
            };
          };
        });
      }),
    DB,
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

async function importWorld(page: Page, name: string) {
  await signedIn(page, '/app/import');
  await chooseFiles(page);
  await page.getByLabel('World name').fill(name);
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByRole('heading', { name: 'World created' })).toBeVisible();
}

test('reload during mapping restores the parsed file, the mapping and the name', async ({
  page,
}) => {
  await signedIn(page, '/app/import');
  expect(await databases(page)).toEqual([]);
  await chooseFiles(page);
  await page.getByLabel('World name').fill('Restored world');
  await expect.poll(() => importDraft(page)).not.toBeNull();
  await expect
    .poll(async () => ((await importDraft(page)) as { data?: { name?: string } }).data?.name)
    .toBe('Restored world');

  await page.reload();
  await expect(page.getByText(/Your import in progress was restored/)).toBeVisible();
  await expect(
    page.getByText(/unencrypted on this device and is removed when you use Clear/),
  ).toBeVisible();
  await expect(page.getByText('Selected: entities.csv')).toBeVisible();
  await expect(page.getByText('Selected: relationships.csv')).toBeVisible();
  await expect(page.getByLabel('World name')).toHaveValue('Restored world');
  await expect(page.getByRole('group', { name: 'Map entities file columns' })).toBeVisible();
  await expect(page.getByLabel('Import counts')).toBeVisible();
  const confirm = page.getByRole('button', { name: 'Confirm import' });
  await expect(confirm).toBeEnabled();

  await confirm.click();
  await expect(page.getByRole('heading', { name: 'World created' })).toBeVisible();
  await expect(page.getByText(/saved to your account in the cloud/)).toBeVisible();
  await expect(page.getByText(/saved on this device as a local draft/)).toHaveCount(0);
  await expect.poll(() => importDraft(page)).toBeNull();
});

test('cancelling the import removes the saved import in progress', async ({ page }) => {
  await signedIn(page, '/app/import');
  await chooseFiles(page);
  await expect.poll(() => importDraft(page)).not.toBeNull();
  await page.getByRole('button', { name: 'Cancel import' }).click();
  await expect.poll(() => importDraft(page)).toBeNull();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  await expect(page.getByText(/Your import in progress was restored/)).toHaveCount(0);
});

test('the default sign-out purge removes the import in progress made in the UI', async ({
  page,
}) => {
  await signedIn(page, '/app/import');
  await chooseFiles(page);
  await expect.poll(() => importDraft(page)).not.toBeNull();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'Sign out and local data' });
  await box.getByRole('button', { name: 'Sign out and remove data' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  await expect.poll(() => databases(page)).toEqual([]);
  expect(await importDraft(page)).toBeNull();
});

test('a created world is saved to the cloud, not the device, and is listed again after a reload', async ({
  page,
}) => {
  await importWorld(page, 'Cloud world');
  // Nothing about the world is on this device: no database exists for the user.
  expect(await databases(page)).toEqual([]);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as never as Record<string, { rows: (t: string) => unknown[] }>
          ).__DW_E2E_CLOUD__?.rows('worlds').length,
      ),
    )
    .toBe(1);

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  await page.getByRole('button', { name: /^World:/ }).click();
  const list = page.getByRole('list', { name: 'Worlds' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('Cloud world');
  await expect(list).toContainText(CLOUD_BADGE);
  await expect(list).not.toContainText(DRAFT_BADGE);
  await expect(list).not.toContainText(/This session only/);
  await list.getByRole('button', { name: /Cloud world/ }).click();

  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(page.getByTestId('selected-world')).toContainText('Cloud world');
  await expect(page.getByTestId('selected-world')).toContainText('2 entities, 1 relationships');
});

const cloudRows = (page: Page, table: string) =>
  page.evaluate(
    (t) =>
      (
        window as never as Record<string, { rows: (t: string) => unknown[] }>
      ).__DW_E2E_CLOUD__?.rows(t).length,
    table,
  );

/**
 * Stage 2 write-through (design 5.12, 16 item 1). Before sync exists there is no local-draft
 * fallback for a save that cannot reach the cloud: it is refused or reported, nothing is queued and
 * nothing is kept on this device, and the import stays on screen so the user can try again.
 */
test('saving a world offline is refused with a reason, nothing is kept or queued, and it saves once back online', async ({
  page,
  context,
}) => {
  await signedIn(page, '/app/import');
  await chooseFiles(page);
  await page.getByLabel('World name').fill('Offline world');
  await expect.poll(() => importDraft(page)).not.toBeNull();

  await context.setOffline(true);
  await page.getByRole('button', { name: 'Confirm import' }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'The world was not created' });
  await expect(alert).toBeVisible();
  // The reason the repository gives. The page also says the browser is offline.
  await expect(alert).toContainText('The service is currently unavailable.');
  await expect(alert).toContainText('Nothing was saved');
  await expect(page.getByText(/You are offline/).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'World created' })).toHaveCount(0);
  expect(await cloudRows(page, 'worlds')).toBe(0);
  // Not saved as a local draft either: the database holds the import in progress and no world.
  await expect(page.getByLabel('World name')).toHaveValue('Offline world');
  expect(await localWorlds(page)).toBe(0);

  await context.setOffline(false);
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByRole('heading', { name: 'World created' })).toBeVisible();
  expect(await cloudRows(page, 'worlds')).toBe(1);
});

test('a save the cloud rejects is reported, not queued, and works when repeated', async ({
  page,
}) => {
  await signedIn(page, '/app/import');
  await chooseFiles(page);
  await page.getByLabel('World name').fill('Retry world');
  await page.evaluate(() => {
    (
      window as never as Record<string, { failNext: (spec: unknown) => void }>
    ).__DW_E2E_CLOUD__?.failNext({
      table: 'worlds',
      operation: 'insert',
      status: 503,
      error: { code: '', message: 'down', details: '', hint: '' },
    });
  });
  await page.getByRole('button', { name: 'Confirm import' }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'The world was not created' });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('Nothing was saved');
  await expect(page.getByRole('heading', { name: 'World created' })).toHaveCount(0);
  expect(await cloudRows(page, 'worlds')).toBe(0);
  expect(await localWorlds(page)).toBe(0);

  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByRole('heading', { name: 'World created' })).toBeVisible();
  expect(await cloudRows(page, 'worlds')).toBe(1);
  // Exactly one world: the failed attempt left nothing behind and nothing was queued to repeat.
  await page.waitForTimeout(300);
  expect(await cloudRows(page, 'worlds')).toBe(1);
});

test('the bundled sample is session only: it is gone after a reload and nothing is saved', async ({
  page,
}) => {
  await signedIn(page, '/app/import');
  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();
  await page.getByRole('button', { name: /^World:/ }).click();
  await expect(page.getByRole('list', { name: 'Worlds' })).toContainText(
    'Bundled sample: this session only',
  );
  expect(await databases(page)).toEqual([]);

  await page.reload();
  await expect(page.getByRole('button', { name: /World: none selected/ })).toBeDisabled();
  expect(await databases(page)).toEqual([]);
});

async function centreNode(canvas: Locator): Promise<Locator> {
  const box = await canvas.boundingBox();
  if (!box) throw new Error('canvas has no box');
  const nodes = canvas.locator('.react-flow__node');
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < (await nodes.count()); i++) {
    const b = await nodes.nth(i).boundingBox();
    if (!b) continue;
    const d = Math.hypot(
      b.x + b.width / 2 - (box.x + box.width / 2),
      b.y + b.height / 2 - (box.y + box.height / 2),
    );
    if (d < bestDistance) {
      best = i;
      bestDistance = d;
    }
  }
  return nodes.nth(best);
}

test('a moved node stays moved after a reload, and Reset layout is saved too', async ({ page }) => {
  await importWorld(page, 'Layout world');
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(2);

  await canvas.scrollIntoViewIfNeeded();
  const node = await centreNode(canvas);
  const before = await node.boundingBox();
  if (!before) throw new Error('node has no box');
  const x = before.x + before.width / 2;
  const y = before.y + before.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 30, { steps: 4 });
  await page.mouse.move(x + 90, y + 60, { steps: 4 });
  await page.mouse.up();
  await expect(canvas).toHaveAttribute('data-moved-nodes', '1');
  await expect.poll(() => storedMoves(page)).toBe(1);
  // The layout is in the cloud only: no database exists on this device.
  expect(await databases(page)).toEqual([]);

  const openExplorer = async () => {
    await page.reload();
    await page.getByRole('button', { name: /^World:/ }).click();
    await page
      .getByRole('list', { name: 'Worlds' })
      .getByRole('button', { name: /Layout world/ })
      .click();
    await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  };
  await openExplorer();
  const again = page.getByTestId('explorer-canvas');
  await expect(again.locator('.react-flow__node')).toHaveCount(2);
  await expect(again).toHaveAttribute('data-moved-nodes', '1');
  const reset = page.getByRole('button', { name: 'Reset layout' });
  await expect(reset).toBeEnabled();

  await reset.click();
  await expect(again).toHaveAttribute('data-moved-nodes', '0');
  await expect.poll(() => storedMoves(page)).toBe(0);
  await openExplorer();
  await expect(page.getByTestId('explorer-canvas')).toHaveAttribute('data-moved-nodes', '0');
});

/**
 * A cloud world offline (a copy of the sample saved to the account). Before sync (stage 2) there is
 * no device copy, so what is already on screen keeps working but a view that has to read the world
 * again says so (P17.3 computed on a local draft in any view). The assertions, exactly:
 * 1. After the reload, no request is made to the sample CSV, so the world came from the cloud
 *    project (the fake one of the e2e build) and not from the sample files.
 * 2. Every request of the page after the reload goes to the local test site (no other origin).
 * 3. After `setOffline(true)`, the Explorer that is already open (render, select, inspect) works,
 *    and the page makes no request at all (a request listener on the page sees none, and the test
 *    server received none).
 * 4. Opening the Scenario Lab offline needs the world from the cloud: it says the world could not
 *    be loaded, still with no request. Back online, after a reload, selecting the world loads it,
 *    and the Scenario Lab and the Report view work.
 * The route chunks are loaded before going offline, because the test has no service worker, so a
 * chunk first requested offline would fail. That is a limit of the test, not of the app.
 */
test('a saved cloud world: the open Explorer works offline with no requests, other views need the cloud', async ({
  page,
  context,
}) => {
  await signedIn(page, '/app/import');
  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();
  // The sample is session only. A copy saved to the account is a cloud world that survives a reload.
  await page.getByRole('button', { name: /^World:/ }).click();
  await page.getByRole('button', { name: 'Manage worlds' }).click();
  await page.getByRole('button', { name: 'Save a copy to my account' }).click();
  await expect(page.getByText(/A copy of the sample was saved to your account/)).toBeVisible();
  expect(await databases(page)).toEqual([]);

  await page.reload();
  const requests: string[] = [];
  page.on('request', (request) => {
    requests.push(request.url());
  });
  await page.getByRole('button', { name: /^World:/ }).click();
  const list = page.getByRole('list', { name: 'Worlds' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText(CLOUD_BADGE);
  await list.getByRole('button', { name: /./ }).first().click();
  // The synthetic label is kept on the saved copy (R-2.x AC3).
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();

  // Load the route code while online.
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Run scenario' })).toBeVisible();
  await page.getByRole('link', { name: 'Reports', exact: true }).click();
  await expect(page.getByTestId('no-scenario')).toBeVisible();
  await page.getByRole('link', { name: 'Explorer', exact: true }).click();
  await expect(page.getByTestId('explorer-canvas').locator('.react-flow__node')).toHaveCount(45);

  expect(requests.filter((u) => u.includes('.csv'))).toEqual([]);
  expect(requests.filter((u) => new URL(u).origin !== site.origin)).toEqual([]);

  await context.setOffline(true);
  const offlineFrom = requests.length;
  const served = site.requests.length;

  // Explore: the graph is on screen, select a node and read the inspector.
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await canvas.locator('.react-flow__node[data-id="bs-02"]').click();
  await expect(canvas).toHaveAttribute('data-selected-key', 'bs-02');
  await expect(page.getByTestId('inspector-id')).toHaveText('bs-02');

  // The Scenario Lab has to read the world again. Offline that fails, and says so.
  await page.getByRole('link', { name: 'Scenario Lab', exact: true }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Could not load this world' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run scenario' })).toHaveCount(0);

  expect(requests.slice(offlineFrom)).toEqual([]);
  expect(site.requests.length).toBe(served);

  // Back online, a reload and selecting the world again load it from the cloud. (Selecting the
  // already selected world does not retry the failed read; that is reported as an open question.)
  await context.setOffline(false);
  await page.reload();
  await page.getByRole('button', { name: /^World:/ }).click();
  await page
    .getByRole('list', { name: 'Worlds' })
    .getByRole('button', { name: /./ })
    .first()
    .click();
  await page.getByLabel('Find entity').fill('bs-02');
  await page.getByRole('checkbox', { name: /bs-02/ }).check();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await expect(page.getByTestId('result-summary')).toHaveText(
    '1 disrupted, 15 affected, 22 relationships affected.',
  );

  // Report.
  await page.getByRole('link', { name: 'Reports', exact: true }).click();
  await expect(page.getByTestId('report')).toBeVisible();
});
