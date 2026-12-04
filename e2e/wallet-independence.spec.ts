import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { buildVerificationBundle, serializeVerificationBundle } from '../src/core/verifier';
import {
  FIXTURE_ENTITY_STATE_CHANGE_HASH,
  FIXTURE_ENTITY_STATE_CHANGE_JSON,
  FIXTURE_SALT,
} from '../src/testing/eventFixtures';
import {
  createRecordInSavedCopy,
  loadSample,
  logIn,
  registerVerifyAndLogIn,
  runBs02,
  startSignedIn,
} from './support/flows';
import {
  REGISTRY,
  WRITE_METHODS,
  chainAnswerer,
  recordRequests,
  type Recorder,
} from './support/network';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';
import {
  WALLET_ACCOUNT,
  WALLET_TX_HASH,
  installMockWallet,
  installNoWallet,
  walletCalls,
  walletListeners,
  walletProbe,
} from './support/wallet';

/**
 * Wallet independence (P11.9; R-9.1 AC1 and AC7, R-9.4 AC7, R-9.5 AC1 to AC3, AC6 and AC7; design
 * 10.3). The first group runs the core flows on a page that has no wallet provider: `window.ethereum`
 * is a getter that counts reads, and EIP-6963 discovery requests are counted. Nothing may touch
 * either. The second group uses an injected mock EIP-1193 provider and records every request it
 * receives. The public RPC URL is intercepted, and every other external host is blocked and listed.
 */
test.use({ serviceWorkers: 'block' });

const BLOCK_TIME = 1_700_000_100;
const BLOCK_NUMBER = 777;

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

/** The wallet was never looked for, and nothing was sent to, or asked of, the chain or the net. */
async function expectWalletUntouched(page: Page, traffic: Recorder): Promise<void> {
  expect(await walletProbe(page)).toEqual({ ethereumReads: 0, discoveryRequests: 0 });
  expect(traffic.rpc.filter((c) => WRITE_METHODS.includes(c.method))).toEqual([]);
  expect(traffic.external).toEqual([]);
}

test.describe('with no wallet provider on the page', () => {
  test('registration, email verification and login complete', async ({ page }) => {
    await installNoWallet(page);
    const traffic = await recordRequests(page, site.origin);
    await registerVerifyAndLogIn(page, site.origin);
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    expect(traffic.rpc).toEqual([]);
    await expectWalletUntouched(page, traffic);
  });

  test('import, simulation and report complete', async ({ page }) => {
    await installNoWallet(page);
    await startSignedIn(page);
    const traffic = await recordRequests(page, site.origin);
    await loadSample(page, site.origin);
    await runBs02(page);
    await page.getByRole('link', { name: 'Reports', exact: true }).click();
    await expect(page.getByTestId('report')).toBeVisible();
    expect(traffic.rpc).toEqual([]);
    await expectWalletUntouched(page, traffic);
  });

  test('event creation, backup and restore complete, and Submit says a wallet is needed', async ({
    page,
  }) => {
    await installNoWallet(page);
    await startSignedIn(page);
    const traffic = await recordRequests(page, site.origin);
    await createRecordInSavedCopy(page, site.origin);

    const card = page.getByTestId('event-card');
    await expect(card.getByRole('button', { name: 'Submit to Base Sepolia' })).toBeDisabled();
    await expect(card.getByTestId('submit-reasons')).toContainText('needs a connected wallet');
    const hash = (await card.getByTestId('event-hash').textContent()) ?? '';

    await page.goto(`${site.origin}/app/backup`);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download backup' }).click();
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dw-wallet-')), 'backup.json');
    await (await downloadPromise).saveAs(file);

    await page.getByLabel('Backup file').setInputFiles(file);
    await page.getByRole('button', { name: 'Restore as a new world' }).click();
    await expect(page.getByTestId('restore-done')).toContainText('Restored as a new world');
    await page.getByRole('link', { name: 'Provenance', exact: true }).click();
    await expect(page.getByTestId('event-hash')).toHaveText(hash);

    expect(traffic.rpc).toEqual([]);
    await expectWalletUntouched(page, traffic);
  });

  test('bundle verification completes against the chain', async ({ page }) => {
    await installNoWallet(page);
    await startSignedIn(page);
    const submitter = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
    const traffic = await recordRequests(page, site.origin, {
      answer: chainAnswerer({
        holds: {
          submitter,
          eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
          blockTime: BLOCK_TIME,
          blockNumber: BLOCK_NUMBER,
        },
      }),
    });
    const built = buildVerificationBundle({
      eventType: 'entity_state_change',
      canonicalJson: FIXTURE_ENTITY_STATE_CHANGE_JSON,
      salt: FIXTURE_SALT,
      eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
      chainId: 84532,
      contract: REGISTRY,
      submitter,
      transactions: [{ txHash: `0x${'ab'.repeat(32)}`, blockNumber: String(BLOCK_NUMBER - 1) }],
    });
    if (!built.ok) throw new Error('bundle fixture must build');
    await page.goto(`${site.origin}/app/verify`);
    await page.setInputFiles('#bundle-file', {
      name: 'bundle.json',
      mimeType: 'application/json',
      buffer: Buffer.from(serializeVerificationBundle(built.value), 'utf8'),
    });
    await page.getByRole('button', { name: 'Check on Base Sepolia' }).click();
    await expect(page.getByRole('heading', { name: 'Result: Verified' })).toBeVisible();
    // Reads only: the check never needs an account, a signature or a transaction.
    expect(traffic.rpc.map((c) => c.method)).toEqual([
      'eth_chainId',
      'eth_getCode',
      'eth_blockNumber',
      'eth_call',
    ]);
    await expectWalletUntouched(page, traffic);
  });
});

test.describe('probe control', () => {
  test('opening the wallet picker is the one action that looks for a wallet', async ({ page }) => {
    await installNoWallet(page);
    await startSignedIn(page);
    await recordRequests(page, site.origin);
    await page.goto(`${site.origin}/app`);
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    expect(await walletProbe(page)).toEqual({ ethereumReads: 0, discoveryRequests: 0 });
    await page.getByRole('button', { name: 'Connect wallet' }).click();
    await page
      .getByRole('dialog', { name: 'Wallet' })
      .getByRole('button', { name: 'Connect wallet' })
      .click();
    await expect.poll(async () => (await walletProbe(page)).discoveryRequests).toBe(1);
    // The `window.ethereum` fallback is read when no wallet announced itself in the short window.
    await expect.poll(async () => (await walletProbe(page)).ethereumReads).toBeGreaterThan(0);
    // The app keeps working: the dashboard is still there and the dialog explains the situation.
    await expect(page.getByRole('dialog', { name: 'Wallet' })).toBeVisible();
  });
});

async function connectFromHeader(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Connect wallet' }).click();
  const walletDialog = page.getByRole('dialog', { name: 'Wallet' });
  await walletDialog.getByRole('button', { name: 'Connect wallet' }).click();
  await walletDialog.getByRole('button', { name: 'Mock wallet' }).click();
  await expect(page.getByText('Wallet: 0xabcd...abcd on Base Sepolia')).toBeVisible();
  await walletDialog.getByRole('button', { name: 'Close' }).click();
}

test.describe('with a mock EIP-1193 wallet', () => {
  test('connecting asks for accounts and the chain id and sends no transaction', async ({
    page,
  }) => {
    await installMockWallet(page);
    await startSignedIn(page);
    const traffic = await recordRequests(page, site.origin, { answer: chainAnswerer() });
    await createRecordInSavedCopy(page, site.origin);
    // The wallet is not asked about anything before the user opens the picker.
    expect(await walletCalls(page)).toEqual([]);

    await connectFromHeader(page);
    expect((await walletCalls(page)).map((c) => c.method)).toEqual([
      'eth_requestAccounts',
      'eth_chainId',
    ]);

    // Using the rest of the app while connected asks the wallet nothing more.
    for (const label of ['Explorer', 'Scenario Lab', 'Reports', 'Provenance', 'Dashboard']) {
      await page
        .getByRole('navigation', { name: 'Application' })
        .getByRole('link', { name: label, exact: true })
        .click();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }
    expect((await walletCalls(page)).map((c) => c.method)).toEqual([
      'eth_requestAccounts',
      'eth_chainId',
    ]);
    expect((await walletCalls(page)).some((c) => c.method === 'eth_sendTransaction')).toBe(false);
    expect(traffic.rpc.filter((c) => WRITE_METHODS.includes(c.method))).toEqual([]);
    expect(traffic.external).toEqual([]);
  });

  test('one Submit sends nothing until confirmed, and a second click on Confirm still sends one transaction', async ({
    page,
  }) => {
    await installMockWallet(page);
    await startSignedIn(page);
    const traffic = await recordRequests(page, site.origin, { answer: chainAnswerer() });
    await createRecordInSavedCopy(page, site.origin);
    await connectFromHeader(page);
    const card = page.getByTestId('event-card');
    const sends = async () =>
      (await walletCalls(page)).filter((c) => c.method === 'eth_sendTransaction');

    // Submit, then Cancel: the request was never made.
    await card.getByRole('button', { name: 'Submit to Base Sepolia' }).click();
    const dialog = page.getByTestId('presign-dialog');
    await expect(dialog).toBeVisible();
    expect(await sends()).toHaveLength(0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect(await sends()).toHaveLength(0);

    // Submit and confirm with a double click: exactly one request reaches the wallet.
    await card.getByRole('button', { name: 'Submit to Base Sepolia' }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Confirm and open my wallet' }).dblclick();
    await expect(card.getByTestId('status-chip')).not.toHaveText('Local');
    expect(await sends()).toHaveLength(1);
    const sent = ((await sends())[0]?.params as { to: string; from: string }[])[0];
    expect(sent?.to.toLowerCase()).toBe(REGISTRY);
    expect(sent?.from.toLowerCase()).toBe(WALLET_ACCOUNT);
    await expect(card.getByTestId('tx-hash')).toHaveText(WALLET_TX_HASH);
    // The node was only read from, never written to.
    expect(traffic.rpc.filter((c) => WRITE_METHODS.includes(c.method))).toEqual([]);
    expect(traffic.external).toEqual([]);
  });

  test('signing out resets the wallet and signing in again does not reconnect it', async ({
    page,
  }) => {
    await installMockWallet(page);
    const traffic = await recordRequests(page, site.origin, { answer: chainAnswerer() });
    await registerVerifyAndLogIn(page, site.origin);
    await connectFromHeader(page);
    expect(await walletListeners(page)).not.toEqual([]);

    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Log in' })).toBeVisible();
    // The listeners the session registered on the provider are gone.
    expect(await walletListeners(page)).toEqual([]);

    await logIn(page);
    await expect(page.getByRole('button', { name: 'Connect wallet' })).toBeVisible();
    await expect(page.getByText(/Wallet: 0xabcd/)).toHaveCount(0);

    // Connected once, in the session that ended. Nothing asked the wallet again.
    expect(
      (await walletCalls(page)).filter((c) => c.method === 'eth_requestAccounts'),
    ).toHaveLength(1);
    expect(traffic.external).toEqual([]);
  });

  test('a reload returns to disconnected and does not ask the wallet to reconnect', async ({
    page,
  }) => {
    await installMockWallet(page);
    await startSignedIn(page);
    const traffic = await recordRequests(page, site.origin, { answer: chainAnswerer() });
    await page.goto(`${site.origin}/app`);
    await connectFromHeader(page);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Connect wallet' })).toBeVisible();
    // The page is new, so the mock's log starts again: no request means no automatic reconnect.
    expect(await walletCalls(page)).toEqual([]);
    expect(traffic.external).toEqual([]);
  });
});
