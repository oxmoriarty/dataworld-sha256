import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { announceSession, assetUrl, gotoAndWaitForShell, listCaches } from './support/page';
import { startSite, type TestSite } from './support/server';

let site: TestSite;
let external: TestSite;
test.beforeEach(async () => {
  site = await startSite();
  external = await startSite();
});
test.afterEach(async () => {
  await site.close();
  await external.close();
});

const runtimeUrls = async (page: Parameters<typeof listCaches>[0]) =>
  (await listCaches(page)).filter((e) => e.cache.startsWith('dw-runtime-')).map((e) => e.url);

test('Test 3: runtime cache restrictions', async ({ page }) => {
  await gotoAndWaitForShell(page, `${site.origin}/`);
  const files = fs.readdirSync(path.join(site.root, 'assets'));
  const load = (u: string) =>
    page.evaluate(
      (url) =>
        import(/* @vite-ignore */ url).then(
          () => 'loaded',
          () => 'failed',
        ),
      u,
    );
  const fetchStatus = (u: string, init?: RequestInit) =>
    page.evaluate(
      ([url, options]) =>
        fetch(url, options as RequestInit).then(
          (r) => r.status,
          () => -1,
        ),
      [u, init ?? {}] as const,
    );

  // Before an authenticated load, eligible requests are served but never stored.
  expect(await load(assetUrl(files, 'Explorer'))).toBe('loaded');
  expect(await fetchStatus('/samples/world-other.csv')).toBe(200);
  expect(await runtimeUrls(page)).toEqual([]);

  // After an authenticated load, same-origin protected bundles and samples are cached.
  await announceSession(page, true);
  expect(await load(assetUrl(files, 'Dashboard'))).toBe('loaded');
  expect(await fetchStatus('/samples/world-entities.csv')).toBe(200);
  await expect
    .poll(async () => (await runtimeUrls(page)).sort())
    .toEqual([assetUrl(files, 'Dashboard'), '/samples/world-entities.csv'].sort());

  // Never cached, even when authenticated: API style paths, other origins, Supabase hosts,
  // query strings, wrong file types, and HTML served for a missing bundle.
  await page.route('https://abc.supabase.co/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' },
      body: '{"user":"x"}',
    }),
  );
  const forbidden = [
    '/auth/v1/token?grant_type=password',
    '/auth/v1/user',
    '/rest/v1/worlds?select=*',
    '/rpc/anchor_world',
    '/storage/v1/object/private/worlds/a.csv',
    'https://abc.supabase.co/rest/v1/worlds',
    'https://abc.supabase.co/auth/v1/token',
    `${external.origin}${assetUrl(files, 'Reports')}`,
    `${external.origin}/samples/world-entities.csv`,
    `${assetUrl(files, 'Reports')}?v=2`,
    '/assets/missing-chunk-abc123.js',
  ];
  for (const url of forbidden) await fetchStatus(url);
  await page.evaluate(
    (u) => fetch(u, { mode: 'no-cors' }).then(() => undefined),
    `${external.origin}${assetUrl(files, 'Reports')}`,
  );
  await page.evaluate(
    (u) => fetch(u, { method: 'POST', body: '{}' }).catch(() => undefined),
    '/rpc/anchor_world',
  );

  const all = await listCaches(page);
  expect((await runtimeUrls(page)).sort()).toEqual(
    [assetUrl(files, 'Dashboard'), '/samples/world-entities.csv'].sort(),
  );
  for (const entry of all) {
    expect(entry.url).not.toMatch(/auth|rest|rpc|storage|supabase|\?/);
    expect(entry.contentType).not.toContain('json');
  }

  // After sign-out the same eligible requests stop populating the cache.
  await announceSession(page, false);
  expect(await load(assetUrl(files, 'Reports'))).toBe('loaded');
  expect(await fetchStatus('/samples/world-other.csv')).toBe(200);
  expect((await runtimeUrls(page)).sort()).toEqual(
    [assetUrl(files, 'Dashboard'), '/samples/world-entities.csv'].sort(),
  );
});
