import { expect, test } from '@playwright/test';
import {
  announceSession,
  cacheNames,
  gotoAndWaitForShell,
  listCaches,
  waitForControlled,
} from './support/page';
import { deployNewVersion, startSite, type TestSite } from './support/server';

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite();
});
test.afterEach(async () => {
  await site.close();
});

const checkForUpdate = (page: Parameters<typeof waitForControlled>[0]) =>
  page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    await reg.update();
    return reg.waiting !== null || reg.installing !== null;
  });

test('Test 5: an update is offered and never forced', async ({ page }) => {
  await gotoAndWaitForShell(page, `${site.origin}/`);
  let navigations = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) navigations += 1;
  });
  // Stands in for unsaved work on the page.
  await page.evaluate(() => {
    const draft = document.createElement('textarea');
    draft.id = 'draft';
    draft.value = 'unsaved text';
    document.body.append(draft);
    (window as unknown as { marker: string }).marker = 'same-page';
  });
  await expect(page.getByText('A new version')).toHaveCount(0);

  deployNewVersion(site.root);
  expect(await checkForUpdate(page)).toBe(true);

  const prompt = page.getByRole('status').filter({ hasText: 'A new version of Data World' });
  await expect(prompt).toBeVisible();
  await page.waitForTimeout(1500);
  // Still the same document: no reload, no navigation, draft intact, old worker still in charge.
  expect(navigations).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { marker?: string }).marker)).toBe(
    'same-page',
  );
  await expect(page.locator('#draft')).toHaveValue('unsaved text');
  expect(
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return { waiting: reg.waiting !== null, active: reg.active?.state };
    }),
  ).toEqual({ waiting: true, active: 'activated' });

  // "Later" hides the prompt and still does nothing to the page.
  await prompt.getByRole('button', { name: 'Later' }).click();
  await expect(prompt).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(navigations).toBe(0);
  await expect(page.locator('#draft')).toHaveValue('unsaved text');
});

test('Test 5b: choosing Update now activates the new version and reloads once', async ({
  page,
}) => {
  await gotoAndWaitForShell(page, `${site.origin}/`);
  deployNewVersion(site.root);
  await checkForUpdate(page);
  const prompt = page.getByRole('status').filter({ hasText: 'A new version of Data World' });
  await expect(prompt).toBeVisible();

  const reloaded = page.waitForEvent('load');
  await prompt.getByRole('button', { name: 'Update now' }).click();
  await reloaded;
  await waitForControlled(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Data World' })).toBeVisible();
  await expect(page.getByText('A new version')).toHaveCount(0);
  // The new version's stylesheet is now part of the cached shell.
  expect((await listCaches(page)).map((e) => e.url).some((u) => u.endsWith('-v2.css'))).toBe(true);
});

test('Test 6: cache lifecycle, version change and cleanup', async ({ page, context }) => {
  // Data that belongs to other parts of the application or other sites' caches.
  await page.goto(`${site.origin}/`);
  await page.evaluate(async () => {
    await caches.open('someone-elses-cache');
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('dataworld:user-1', 1);
      open.onsuccess = () => {
        open.result.close();
        resolve();
      };
      open.onerror = () => {
        reject(new Error('indexedDB failed'));
      };
    });
    localStorage.setItem('keep', 'me');
  });

  // First installation: one shell cache, worker active.
  await waitForControlled(page);
  const first = (await cacheNames(page)).filter((n) => n.startsWith('dw-'));
  expect(first).toHaveLength(1);
  expect(first[0]).toMatch(/^dw-shell-[0-9a-f]{8}$/);

  // Subsequent load: same caches, no new install.
  await page.reload();
  await waitForControlled(page);
  expect((await cacheNames(page)).filter((n) => n.startsWith('dw-'))).toEqual(first);

  // A signed-in window populates the runtime cache of version 1.
  await announceSession(page, true);
  await page.evaluate(() => fetch('/samples/world-entities.csv').then((r) => r.text()));
  await expect
    .poll(async () => (await cacheNames(page)).filter((n) => n.startsWith('dw-runtime-')).length)
    .toBe(1);

  // New version installs next to the old one. Nothing is deleted while v1 is active.
  deployNewVersion(site.root);
  await checkForUpdate(page);
  await expect
    .poll(async () => (await cacheNames(page)).filter((n) => n.startsWith('dw-shell-')).length)
    .toBe(2);
  expect(await cacheNames(page)).toEqual(expect.arrayContaining(first));

  // The user updates: obsolete shell and runtime caches go, unrelated data stays.
  const reloaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Update now' }).click();
  await reloaded;
  await waitForControlled(page);
  const after = await cacheNames(page);
  const owned = after.filter((n) => n.startsWith('dw-'));
  expect(owned).toHaveLength(1);
  expect(owned[0]).not.toBe(first[0]);
  expect(after).toContain('someone-elses-cache');
  expect(
    await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)),
  ).toContain('dataworld:user-1');
  expect(await page.evaluate(() => localStorage.getItem('keep'))).toBe('me');

  // The new shell works offline, and a missing resource fails gracefully instead of hanging.
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Data World' })).toBeVisible();
  const missing = await page.evaluate(async () => {
    const results: number[] = [];
    for (const url of ['/assets/never-cached-abc.js', '/samples/world-entities.csv']) {
      results.push(
        await fetch(url).then(
          (r) => r.status,
          () => -1,
        ),
      );
    }
    return results;
  });
  expect(missing).toEqual([504, 504]);
});
