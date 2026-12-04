import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { createRecordInSavedCopy, startSignedIn } from './support/flows';
import { chainAnswerer, recordRequests } from './support/network';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';
import { WALLET_ACCOUNT, WALLET_TX_HASH, installMockWallet } from './support/wallet';

/**
 * Offline after sync (P13.2; R-16.3 AC1 and AC2, R-16.4, R-1.1). A saved world is synced, a record
 * is anchored through a mock wallet, and then the browser goes offline with `setOffline`. Offline,
 * each capability that R-16.3 lists is used from the device, and the page makes no request. What
 * needs a connection (Submit, receipt checks, recovery, on-chain verification, Sync now) is
 * disabled with its reason. Back online, everything created offline syncs and the "pending sync"
 * labels go. The route code of each view is loaded first, because the test has no service worker.
 */
test.use({ serviceWorkers: 'block' });

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

const nav = (page: Page) => page.getByRole('navigation', { name: 'Application' });
const go = (page: Page, label: string) =>
  nav(page).getByRole('link', { name: label, exact: true }).click();

const cloudRows = (page: Page, table: string) =>
  page.evaluate(
    (t) =>
      (
        window as never as Record<string, { rows: (t: string) => unknown[] }>
      ).__DW_E2E_CLOUD__?.rows(t).length,
    table,
  );

/** The node nearest the middle of the canvas, away from the minimap and the controls. */
async function centreNode(canvas: Locator): Promise<Locator> {
  const box = await canvas.boundingBox();
  if (!box) throw new Error('canvas has no box');
  const nodes = canvas.locator('.react-flow__node');
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < (await nodes.count()); i += 1) {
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

async function dragBy(page: Page, node: Locator, dx: number, dy: number): Promise<void> {
  const box = await node.boundingBox();
  if (!box) throw new Error('node has no box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

test('every capability of R-16.3 works offline from the device, and what was made offline syncs afterwards', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await installMockWallet(page);
  await startSignedIn(page);
  const traffic = await recordRequests(page, site.origin, {
    answer: chainAnswerer({
      receipt: { txHash: WALLET_TX_HASH, from: WALLET_ACCOUNT, blockNumber: 4242 },
    }),
  });

  // Online: a saved copy of the sample with one anchored record, all synced.
  await createRecordInSavedCopy(page, site.origin);
  await page.getByRole('button', { name: 'Connect wallet' }).click();
  const walletDialog = page.getByRole('dialog', { name: 'Wallet' });
  await walletDialog.getByRole('button', { name: 'Connect wallet' }).click();
  await walletDialog.getByRole('button', { name: 'Mock wallet' }).click();
  await expect(page.getByText('Wallet: 0xabcd...abcd on Base Sepolia')).toBeVisible();
  await walletDialog.getByRole('button', { name: 'Close' }).click();
  const anchoredCard = page.getByTestId('event-card').first();
  await anchoredCard.getByRole('button', { name: 'Submit to Base Sepolia' }).click();
  await page.getByRole('button', { name: 'Confirm and open my wallet' }).click();
  await expect(anchoredCard.getByTestId('status-chip')).toHaveText('Confirmed');
  await expect(page.getByText(/Sync: synced/)).toBeVisible();
  await expect.poll(() => cloudRows(page, 'worlds')).toBe(1);
  const anchoredHash = (await anchoredCard.getByTestId('event-hash').textContent()) ?? '';

  // Load the route code while online.
  for (const label of ['Explorer', 'Scenario Lab', 'Reports', 'Backup & Data', 'Provenance']) {
    await go(page, label);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }

  await context.setOffline(true);
  const served = site.requests.length;
  const rpcBefore = traffic.rpc.length;
  await expect(page.getByText(/Sync: offline/)).toBeVisible();

  // Explore, and move a node: the layout is saved on the device.
  await go(page, 'Explorer');
  const canvas = page.getByTestId('explorer-canvas');
  await expect(canvas.locator('.react-flow__node')).toHaveCount(45);
  await canvas.scrollIntoViewIfNeeded();
  await dragBy(page, await centreNode(canvas), 70, 50);
  await expect(canvas).toHaveAttribute('data-moved-nodes', '1');

  // Simulate, save the scenario, view the report and save it.
  await go(page, 'Scenario Lab');
  await page.getByLabel('Find entity').fill('bs-02');
  await page.getByRole('checkbox', { name: /bs-02/ }).check();
  await page.getByRole('button', { name: 'Run scenario' }).click();
  await expect(page.getByTestId('result-summary')).toHaveText(
    '1 disrupted, 15 affected, 22 relationships affected.',
  );
  await page.getByRole('button', { name: 'Save scenario' }).click();
  await expect(page.getByRole('button', { name: 'Scenario saved' })).toBeVisible();
  await expect(page.getByTestId('saved-scenarios').getByText('Pending sync').first()).toBeVisible();
  await go(page, 'Reports');
  await expect(page.getByTestId('report')).toBeVisible();
  await page.getByRole('button', { name: 'Save report' }).click();
  await expect(page.getByRole('button', { name: 'Report saved', exact: true })).toBeVisible();
  await expect(page.getByText('Pending sync')).toBeVisible();

  // Create a provenance record: it shows "Pending sync" until the account has it (R-16.3 AC2).
  await go(page, 'Provenance');
  const cards = page.getByTestId('event-card');
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(cards).toHaveCount(2);
  const created = cards.filter({ hasText: 'Pending sync' });
  const anchored = cards.filter({ hasText: anchoredHash });
  await expect(created).toHaveCount(1);
  // Submitting, receipt checks and recovery need a connection, and the cards say so.
  await expect(created.getByRole('button', { name: 'Submit to Base Sepolia' })).toBeDisabled();
  await expect(created.getByTestId('submit-reasons')).toContainText(
    'You are offline. Submitting to Base Sepolia needs a connection.',
  );
  await expect(created.getByRole('button', { name: 'Find an existing anchor' })).toBeDisabled();
  await expect(anchored.getByRole('button', { name: 'Check on-chain' })).toBeDisabled();

  // Export a verification bundle of the anchored record, from the device.
  await anchored.getByRole('button', { name: 'Export verification bundle' }).click();
  const bundleDownload = page.waitForEvent('download');
  await anchored.getByRole('button', { name: 'Download bundle' }).click();
  const bundleFile = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'dw-offline-')),
    'bundle.json',
  );
  await (await bundleDownload).saveAs(bundleFile);
  const bundle = JSON.parse(fs.readFileSync(bundleFile, 'utf8')) as Record<string, unknown>;
  expect(JSON.stringify(bundle)).toContain(anchoredHash);
  expect(JSON.stringify(bundle)).toContain(WALLET_TX_HASH);

  // Export a backup, from the device.
  await go(page, 'Backup & Data');
  const backupDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup' }).click();
  await backupDownload;

  // Nothing was requested while offline: no site request, no RPC call, no other host.
  expect(site.requests.length).toBe(served);
  expect(traffic.rpc.length).toBe(rpcBefore);
  expect(traffic.external).toEqual([]);

  // Back online: the queue drains and the labels go.
  await context.setOffline(false);
  await expect(page.getByText(/Sync: synced/)).toBeVisible();
  await expect.poll(() => cloudRows(page, 'scenarios')).toBe(1);
  await expect.poll(() => cloudRows(page, 'impact_reports')).toBe(1);
  await expect.poll(() => cloudRows(page, 'provenance_events')).toBe(2);
  await go(page, 'Provenance');
  await expect(page.getByTestId('event-card')).toHaveCount(2);
  await expect(page.getByText('Pending sync')).toHaveCount(0);
});
