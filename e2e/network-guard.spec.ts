import { expect, test } from '@playwright/test';
import { recordRequests } from './support/network';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * The suite never uses the real network (P13.2). `playwright.config.ts` makes every host except the
 * local test server unresolvable, and `support/network.ts` records and aborts what a test did not
 * answer. These two tests prove both mechanisms work, so a green run means no real request was
 * possible and the recorded lists mean what they say.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

test('a request to any other host cannot be made, even without a recorder', async ({ page }) => {
  await page.goto(`${site.origin}/privacy`);
  const outcome = await page.evaluate(() =>
    fetch('https://example.com/', { mode: 'no-cors' }).then(
      () => 'reached',
      (error: unknown) => (error instanceof Error ? error.name : 'failed'),
    ),
  );
  expect(outcome).toBe('TypeError');
  // The local site still answers.
  const local = await page.evaluate(() => fetch('/privacy').then((r) => r.status));
  expect(local).toBe(200);
});

test('the recorder lists a host that was asked for, and answers the one public RPC URL', async ({
  page,
}) => {
  const traffic = await recordRequests(page, site.origin);
  await page.goto(`${site.origin}/privacy`);
  const outcomes = await page.evaluate(async () => {
    const blocked = await fetch('https://tracker.example/pixel', { mode: 'no-cors' }).then(
      () => 'reached',
      () => 'blocked',
    );
    const rpc = await fetch('https://sepolia.base.org/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
    }).then((r) => r.json() as Promise<{ result: string }>);
    return { blocked, rpc: rpc.result };
  });
  expect(outcomes).toEqual({ blocked: 'blocked', rpc: '0x14a34' });
  expect(traffic.external).toEqual(['https://tracker.example/pixel']);
  expect(traffic.rpc.map((c) => c.method)).toEqual(['eth_chainId']);
});
