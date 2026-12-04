import { expect, test, type Page } from '@playwright/test';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Anchoring with an injected mock EIP-1193 provider (P11.7, P11.8, R-8.6, R-9.1, R-9.4 AC7). The
 * page has no real wallet. A mock provider announces itself through EIP-6963 when the user opens
 * the picker. The public RPC URL is intercepted and answers canned `eth_*` results, so no request
 * leaves the machine: every other external request is blocked. The e2e build has a dummy registry
 * address (`E2E_REGISTRY_ADDRESS` in vite.config.ts) and a fake cloud project.
 */
test.use({ serviceWorkers: 'block' });

const RPC_URL = 'https://sepolia.base.org/';
/** Must equal E2E_REGISTRY_ADDRESS in vite.config.ts. */
const REGISTRY = '0x00000000000000000000000000000000000e2e01';
const ACCOUNT = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
const TX_HASH = `0x${'5e'.repeat(32)}`;
const BLOCK = 4242;

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

interface RpcCall {
  method: string;
  body: string;
}

function answer(call: { id: unknown; method: string }): unknown {
  const respond = (result: unknown) => ({ jsonrpc: '2.0', id: call.id, result });
  switch (call.method) {
    case 'eth_chainId':
      return respond('0x14a34');
    case 'eth_blockNumber':
      return respond(`0x${BLOCK.toString(16)}`);
    case 'eth_getCode':
      return respond('0x608060405234801561001057600080fd5b50');
    case 'eth_call':
      return respond('0x');
    case 'eth_getTransactionReceipt':
      return respond({
        transactionHash: TX_HASH,
        transactionIndex: '0x0',
        blockHash: `0x${'bb'.repeat(32)}`,
        blockNumber: `0x${BLOCK.toString(16)}`,
        from: ACCOUNT,
        to: REGISTRY,
        cumulativeGasUsed: '0x5208',
        gasUsed: '0x5208',
        effectiveGasPrice: '0x1',
        contractAddress: null,
        logs: [],
        logsBloom: `0x${'00'.repeat(256)}`,
        status: '0x1',
        type: '0x2',
      });
    default:
      return { jsonrpc: '2.0', id: call.id, error: { code: -32601, message: 'method not found' } };
  }
}

async function interceptNetwork(page: Page): Promise<{ rpc: RpcCall[]; external: string[] }> {
  const traffic = { rpc: [] as RpcCall[], external: [] as string[] };
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith(site.origin)) {
      await route.continue();
      return;
    }
    if (url === RPC_URL) {
      const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
        'access-control-allow-methods': 'POST, OPTIONS',
      };
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: cors });
        return;
      }
      const text = route.request().postData() ?? 'null';
      const body = JSON.parse(text) as unknown;
      const calls = (Array.isArray(body) ? body : [body]) as { id: unknown; method: string }[];
      for (const c of calls) traffic.rpc.push({ method: c.method, body: text });
      const replies = calls.map(answer);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: cors,
        body: JSON.stringify(Array.isArray(body) ? replies : replies[0]),
      });
      return;
    }
    traffic.external.push(url);
    await route.abort('blockedbyclient');
  });
  return traffic;
}

/** Installs a mock wallet that answers like an EIP-1193 provider and records every request. */
async function installMockWallet(page: Page): Promise<void> {
  await page.addInitScript(
    ([account, txHash]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__DW_E2E_INIT__ = { state: 'authenticated' };
      const calls: { method: string; params: unknown }[] = [];
      w.__walletCalls = calls;
      const provider = {
        request: ({ method, params }: { method: string; params?: unknown }) => {
          calls.push({ method, params });
          switch (method) {
            case 'eth_requestAccounts':
              return Promise.resolve([account]);
            case 'eth_chainId':
              return Promise.resolve('0x14a34');
            case 'eth_sendTransaction':
              return Promise.resolve(txHash);
            default:
              return Promise.reject(Object.assign(new Error('unsupported'), { code: -32601 }));
          }
        },
        on: () => undefined,
        removeListener: () => undefined,
      };
      window.addEventListener('eip6963:requestProvider', () => {
        window.dispatchEvent(
          new CustomEvent('eip6963:announceProvider', {
            detail: {
              info: {
                uuid: 'mock-wallet',
                name: 'Mock wallet',
                icon: 'data:image/svg+xml;base64,PHN2Zy8+',
                rdns: 'test.mock',
              },
              provider,
            },
          }),
        );
      });
    },
    [ACCOUNT, TX_HASH] as const,
  );
}

const walletCalls = (page: Page): Promise<{ method: string; params: unknown }[]> =>
  page.evaluate(
    () =>
      (window as unknown as { __walletCalls: { method: string; params: unknown }[] }).__walletCalls,
  );

async function createSnapshot(page: Page): Promise<void> {
  await page.goto(`${site.origin}/app/import`);
  await page.getByRole('button', { name: /Load sample/ }).click();
  await expect(page.getByRole('button', { name: /World: .*Synthetic data/ })).toBeVisible();
  await page.getByRole('button', { name: /^World:/ }).click();
  await page.getByRole('button', { name: 'Manage worlds' }).click();
  await page.getByRole('button', { name: 'Save a copy to my account' }).click();
  await expect(page.getByText(/A copy of the sample was saved on this device/)).toBeVisible();
  await page
    .getByRole('list', { name: 'Worlds' })
    .getByRole('button', { name: /Cloud: synced/ })
    .click();
  await page.getByRole('link', { name: 'Provenance', exact: true }).click();
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByTestId('event-card')).toHaveCount(1);
}

test('one Submit and one confirmation make exactly one transaction, and only the hash goes to the RPC', async ({
  page,
}) => {
  const traffic = await interceptNetwork(page);
  await installMockWallet(page);
  await createSnapshot(page);

  // Without a wallet: disabled, with the reason.
  const card = page.getByTestId('event-card');
  await expect(card.getByRole('button', { name: 'Submit to Base Sepolia' })).toBeDisabled();
  await expect(card.getByTestId('submit-reasons')).toContainText('needs a connected wallet');
  expect(await walletCalls(page)).toEqual([]);

  // Connect from the header: accounts and chain id only.
  await page.getByRole('button', { name: 'Connect wallet' }).click();
  const walletDialog = page.getByRole('dialog', { name: 'Wallet' });
  await walletDialog.getByRole('button', { name: 'Connect wallet' }).click();
  await walletDialog.getByRole('button', { name: 'Mock wallet' }).click();
  await expect(page.getByText('Wallet: 0xabcd...abcd on Base Sepolia')).toBeVisible();
  expect((await walletCalls(page)).map((c) => c.method)).toEqual([
    'eth_requestAccounts',
    'eth_chainId',
  ]);
  await walletDialog.getByRole('button', { name: 'Close' }).click();

  // Submit runs the checks and the simulation, then waits for the dialog.
  await card.getByRole('button', { name: 'Submit to Base Sepolia' }).click();
  const dialog = page.getByTestId('presign-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('presign-statement')).toHaveText(
    'Only this hash and your wallet address become public.',
  );
  const hash = (await card.getByTestId('event-hash').textContent()) ?? '';
  await expect(dialog.getByTestId('presign-hash')).toHaveText(hash);
  expect((await walletCalls(page)).map((c) => c.method)).not.toContain('eth_sendTransaction');

  await dialog.getByRole('button', { name: 'Confirm and open my wallet' }).click();
  await expect(card.getByTestId('status-chip')).toHaveText('Confirmed');
  const sends = (await walletCalls(page)).filter((c) => c.method === 'eth_sendTransaction');
  expect(sends).toHaveLength(1);
  const sent = (sends[0]?.params as { to: string; data: string; from: string }[])[0];
  expect(sent?.to.toLowerCase()).toBe(REGISTRY);
  expect(sent?.from.toLowerCase()).toBe(ACCOUNT);
  // Selector plus exactly one 32-byte argument, and that argument is the event hash.
  expect(sent?.data).toHaveLength(2 + 8 + 64);
  expect(sent?.data.slice(10)).toBe(hash.slice(2));

  // The facts shown are the wallet's hash and the RPC's receipt.
  const tx = card.getByTestId('transaction');
  await expect(tx.getByTestId('tx-hash')).toHaveText(TX_HASH);
  await expect(tx).toContainText(`Confirmed in block ${String(BLOCK)}`);
  const link = tx.getByRole('link', { name: /View on Basescan/ });
  await expect(link).toHaveAttribute('href', `https://sepolia.basescan.org/tx/${TX_HASH}`);
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');

  // Nothing but the hash reached the RPC: no salt, no payload.
  const salt = (await card.getByTestId('salt').textContent()) ?? '';
  const canonical = (await card.getByTestId('canonical-json').textContent()) ?? '';
  expect(salt).toMatch(/^0x[0-9a-f]{64}$/);
  for (const call of traffic.rpc) {
    expect(call.body).not.toContain(salt.slice(2));
    expect(call.body).not.toContain(canonical.slice(0, 40));
  }
  expect(traffic.external).toEqual([]);

  // The state survives a reload without a wallet, and nothing is sent again.
  await page.reload();
  await expect(page.getByTestId('event-card').getByTestId('status-chip')).toHaveText('Confirmed');
  expect((await walletCalls(page)).filter((c) => c.method === 'eth_sendTransaction')).toHaveLength(
    0,
  );
});
