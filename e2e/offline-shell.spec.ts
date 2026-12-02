import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  announceSession,
  assetUrl,
  cacheNames,
  gotoAndWaitForShell,
  listCaches,
  waitForControlled,
} from './support/page';
import {
  protectedChunkPrefixes,
  readPrecacheManifest,
  startSite,
  type TestSite,
} from './support/server';

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite();
});
test.afterEach(async () => {
  await site.close();
});

test('Test 1: the public shell reloads offline', async ({ page, context }) => {
  await gotoAndWaitForShell(page, `${site.origin}/`);

  const cached = await listCaches(page);
  expect(cached.map((e) => e.url)).toContain('/index.html');
  expect(cached.every((e) => e.cache.startsWith('dw-shell-'))).toBe(true);

  const start = site.requests.length;
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Data World' })).toBeVisible();
  // Nothing from the page reached the server, so it really came from the worker cache.
  expect(appRequestsSince(start)).toEqual([]);
  // The offline notice does not claim that user data is available.
  await expect(page.getByRole('status')).toContainText('Only the public pages are available');
  await expect(page.locator('body')).not.toContainText(/your (worlds|data) (is|are) available/i);

  // Other public pages and unknown paths load from the same cached shell.
  await page.goto(`${site.origin}/login`);
  await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
  await page.goto(`${site.origin}/does-not-exist`);
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  expect(appRequestsSince(start)).toEqual([]);
});

/**
 * Paths requested since `start`, without the browser's own worker update checks. Chromium
 * re-checks `/sw.js` shortly after a navigation, from the browser process, which
 * `context.setOffline()` does not cover, so such a check may reach the server while the page is
 * "offline". It is not traffic from the page and is never answered by the worker, so it says
 * nothing about where the page came from. Only `/sw.js` may be excluded this way.
 */
function appRequestsSince(start: number): string[] {
  const recent = site.requests.slice(start);
  for (const r of recent) if (r.workerScriptCheck) expect(r.path).toBe('/sw.js');
  return recent.filter((r) => !r.workerScriptCheck).map((r) => r.path);
}

test('Test 2: the precache list holds only the public shell', async ({ page }) => {
  const manifest = readPrecacheManifest(site.root);
  const urls = manifest.map((e) => e.url);
  expect(urls.length).toBeGreaterThan(3);

  const distFiles = fs.readdirSync(path.join(site.root, 'assets'));
  const protectedPrefixes = protectedChunkPrefixes();
  expect(protectedPrefixes.length).toBeGreaterThan(5);
  for (const url of urls) {
    expect(url).not.toMatch(/^[a-z]+:\/\//i);
    expect(url).not.toMatch(/\.csv$|\.map$|\.env|samples\/|supabase|rpc|auth|testing|secret/i);
    expect(fs.existsSync(path.join(site.root, url))).toBe(true);
    for (const prefix of protectedPrefixes) {
      expect(url, `${prefix} must not be precached`).not.toMatch(
        new RegExp(`assets/${prefix}-[^/]*\\.js$`),
      );
    }
  }
  // The sample CSVs are real files in the build and are not precached.
  for (const name of ['entities.csv', 'relationships.csv']) {
    expect(fs.existsSync(path.join(site.root, 'samples', name))).toBe(true);
    expect(urls).not.toContain(`samples/${name}`);
  }
  expect(fs.readdirSync(path.join(site.root, 'samples')).sort()).toEqual([
    'entities.csv',
    'relationships.csv',
  ]);
  // Protected chunks exist in the build but are absent from the list.
  expect(distFiles.some((f) => f.startsWith('Dashboard-'))).toBe(true);
  expect(urls).not.toContain(assetUrl(distFiles, 'Dashboard').slice(1));
  // The public pages are present.
  for (const name of ['Landing', 'Login', 'Register', 'Privacy']) {
    expect(urls).toContain(assetUrl(distFiles, name).slice(1));
  }
  expect(urls).toContain('index.html');

  // The browser cache holds exactly the manifest after install.
  await gotoAndWaitForShell(page, `${site.origin}/`);
  const cachedPaths = (await listCaches(page)).map((e) => e.url.replace(/^\//, '')).sort();
  expect(cachedPaths).toEqual([...urls].sort());
});

test('Test 4: cached assets do not bypass the authentication guard', async ({ page, context }) => {
  await gotoAndWaitForShell(page, `${site.origin}/`);
  const files = fs.readdirSync(path.join(site.root, 'assets'));

  // A signed-in window loads a protected bundle, which the worker caches.
  await announceSession(page, true);
  await page.evaluate((u) => import(/* @vite-ignore */ u), assetUrl(files, 'Dashboard'));
  await expect
    .poll(async () => (await listCaches(page)).map((e) => e.url))
    .toContain(assetUrl(files, 'Dashboard'));
  await announceSession(page, false);

  // Public assets stay available offline, and the guard still sends /app to login.
  await context.setOffline(true);
  for (const route of ['/app', '/app/account', '/app/import']) {
    await page.goto(`${site.origin}${route}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/login');
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Explorer' })).toHaveCount(0);
  }

  // Without a session the cached protected bundle is not served: the import fails offline.
  const imported = await page.evaluate(
    (u) =>
      import(/* @vite-ignore */ u).then(
        () => 'loaded',
        () => 'failed',
      ),
    assetUrl(files, 'Dashboard') + '?probe=1',
  );
  expect(imported).toBe('failed');
  const unauthenticatedFetch = await page.evaluate(
    async (u) => (await fetch(u)).status,
    assetUrl(files, 'Dashboard'),
  );
  expect(unauthenticatedFetch).toBe(504);

  // No protected route or other HTML document is in any cache. Only the shell index.html is.
  const html = (await listCaches(page)).filter((e) => e.contentType.includes('html'));
  expect(html.map((e) => e.url)).toEqual(['/index.html']);
  expect((await listCaches(page)).some((e) => e.url.startsWith('/app'))).toBe(false);
  expect(await cacheNames(page)).toHaveLength(2);
  await waitForControlled(page);
});
