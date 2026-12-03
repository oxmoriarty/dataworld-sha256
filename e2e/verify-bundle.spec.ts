import { expect, test, type Page } from '@playwright/test';
import { buildVerificationBundle, serializeVerificationBundle } from '../src/core/verifier';
import {
  FIXTURE_ENTITY_STATE_CHANGE_HASH,
  FIXTURE_ENTITY_STATE_CHANGE_JSON,
  FIXTURE_SALT,
} from '../src/testing/eventFixtures';
import { E2E_DIST, copyBuild, startSite, type TestSite } from './support/server';

/**
 * Standalone verifier (P12.3, R-10.3 AC5, R-10.1 AC6). Runs against the e2e build, where a
 * FakeAuthService provides the session and the registry address is the dummy address baked in by
 * `vite.config.ts`. The public RPC URL is intercepted and answers canned `eth_*` results. Every
 * Supabase-looking endpoint is blocked, and the test asserts that none was requested.
 *
 * The "no Supabase requests" assertions are not proof on their own. They confirm runtime behaviour
 * in the e2e build only, for the flows below. The real guard is the import-boundary rule
 * (`verifier-imports-cloud` in `scripts/lib/boundaries.ts`) and its reachability test in
 * `scripts/boundaries.repo.test.ts`: verifier code cannot import the cloud adapter or Supabase.
 */
test.use({ serviceWorkers: 'block' });

const RPC_URL = 'https://sepolia.base.org/';
/** Must equal E2E_REGISTRY_ADDRESS in vite.config.ts. */
const REGISTRY = '0x00000000000000000000000000000000000e2e01';
const SUBMITTER = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
const BLOCK_TIME = 1_700_000_100;
const BLOCK_NUMBER = 777;

const DATA_PATHS = ['/rest/', '/auth/', '/rpc/', '/storage/'];
const isSupabase = (url: string): boolean =>
  /\.supabase\.(co|in)\b/.test(url) || DATA_PATHS.some((p) => new URL(url).pathname.startsWith(p));

let site: TestSite;
test.beforeEach(async () => {
  site = await startSite(copyBuild(E2E_DIST));
});
test.afterEach(async () => {
  await site.close();
});

const word = (value: bigint | number): string => BigInt(value).toString(16).padStart(64, '0');

interface RpcCall {
  method: string;
  params: unknown[];
}

/** Answers JSON-RPC like a Base Sepolia node that holds one anchor: (SUBMITTER, event hash). */
function answer(call: { id: unknown; method: string; params?: unknown[] }): unknown {
  const respond = (result: string) => ({ jsonrpc: '2.0', id: call.id, result });
  switch (call.method) {
    case 'eth_chainId':
      return respond('0x14a34');
    case 'eth_blockNumber':
      return respond(`0x${BLOCK_NUMBER.toString(16)}`);
    case 'eth_getCode':
      return respond('0x608060405234801561001057600080fd5b50');
    case 'eth_call': {
      const tx = (call.params?.[0] ?? {}) as { data?: string; input?: string; to?: string };
      const data = (tx.data ?? tx.input ?? '').toLowerCase();
      const args = data.slice(10);
      const known =
        tx.to?.toLowerCase() === REGISTRY &&
        args ===
          `${'0'.repeat(24)}${SUBMITTER.slice(2)}${FIXTURE_ENTITY_STATE_CHANGE_HASH.slice(2)}`;
      return respond(`0x${word(known ? 1 : 0)}${word(known ? BLOCK_TIME : 0)}`);
    }
    default:
      return { jsonrpc: '2.0', id: call.id, error: { code: -32601, message: 'method not found' } };
  }
}

interface Traffic {
  rpc: RpcCall[];
  blockedSupabase: string[];
  external: string[];
}

async function intercept(page: Page): Promise<Traffic> {
  const traffic: Traffic = { rpc: [], blockedSupabase: [], external: [] };
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith(site.origin) && !isSupabase(url)) {
      await route.continue();
      return;
    }
    if (isSupabase(url)) {
      traffic.blockedSupabase.push(url);
      await route.abort('blockedbyclient');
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
      const body = JSON.parse(route.request().postData() ?? 'null') as unknown;
      const calls = (Array.isArray(body) ? body : [body]) as {
        id: unknown;
        method: string;
        params?: unknown[];
      }[];
      for (const c of calls) traffic.rpc.push({ method: c.method, params: c.params ?? [] });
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

function bundleText(
  overrides: Partial<Parameters<typeof buildVerificationBundle>[0]> = {},
): string {
  const built = buildVerificationBundle({
    eventType: 'entity_state_change',
    canonicalJson: FIXTURE_ENTITY_STATE_CHANGE_JSON,
    salt: FIXTURE_SALT,
    eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
    chainId: 84532,
    contract: REGISTRY,
    submitter: SUBMITTER,
    transactions: [{ txHash: `0x${'ab'.repeat(32)}`, blockNumber: String(BLOCK_NUMBER - 1) }],
    ...overrides,
  });
  if (!built.ok) throw new Error('bundle fixture must build');
  return serializeVerificationBundle(built.value);
}

async function openVerifier(page: Page, userId = 'e2e-user'): Promise<Traffic> {
  await page.addInitScript((id) => {
    (window as unknown as { __DW_E2E_INIT__: unknown }).__DW_E2E_INIT__ = {
      state: 'authenticated',
      userId: id,
    };
  }, userId);
  const traffic = await intercept(page);
  await page.goto(`${site.origin}/app/verify`);
  await expect(page.getByRole('heading', { level: 1, name: 'Verify' })).toBeVisible();
  return traffic;
}

async function load(page: Page, text: string, name = 'bundle.json'): Promise<void> {
  await page.setInputFiles('#bundle-file', {
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(text, 'utf8'),
  });
}

const supabaseRequestsSeenByServer = (): string[] =>
  site.requests.map((r) => r.path).filter((p) => DATA_PATHS.some((d) => p.startsWith(d)));

test('verifies a bundle while logged in, with every Supabase endpoint blocked', async ({
  page,
}) => {
  const traffic = await openVerifier(page);
  await load(page, bundleText());
  await expect(page.getByRole('heading', { name: 'Bundle loaded' })).toBeVisible();
  // Nothing has been sent to the chain until the user presses the button.
  expect(traffic.rpc).toEqual([]);

  await page.getByRole('button', { name: 'Check on Base Sepolia' }).click();
  await expect(page.getByRole('heading', { name: 'Result: Verified' })).toBeVisible();
  await expect(page.getByText(/anchored this hash at 2023-11-14T22:15:00Z/)).toBeVisible();
  await expect(page.getByText(`Checked against block ${String(BLOCK_NUMBER)}`)).toBeVisible();
  await expect(
    page.getByText(/does not prove that the content of the record is true/),
  ).toBeVisible();

  // The only reads are public chain reads, pinned to the block number that was read first.
  expect(traffic.rpc.map((c) => c.method)).toEqual([
    'eth_chainId',
    'eth_getCode',
    'eth_blockNumber',
    'eth_call',
  ]);
  expect(traffic.rpc[3]?.params[1]).toBe(`0x${BLOCK_NUMBER.toString(16)}`);

  // No Supabase data requests in this run: none left the page, none reached the server, none was
  // blocked. This confirms runtime behaviour in the e2e build only; the import-boundary rule is
  // the guard.
  expect(traffic.blockedSupabase).toEqual([]);
  expect(supabaseRequestsSeenByServer()).toEqual([]);
  expect(traffic.external).toEqual([]);
});

test('a bundle exported by another account verifies for a different logged-in user', async ({
  page,
}) => {
  // The file carries no account data, so any logged-in user gets the same result.
  const traffic = await openVerifier(page, 'some-other-account');
  await load(page, bundleText());
  await page.getByRole('button', { name: 'Check on Base Sepolia' }).click();
  await expect(page.getByRole('heading', { name: 'Result: Verified' })).toBeVisible();
  expect(traffic.blockedSupabase).toEqual([]);
  expect(supabaseRequestsSeenByServer()).toEqual([]);
});

test('a tampered payload gives a mismatch and never reaches the chain', async ({ page }) => {
  const traffic = await openVerifier(page);
  await load(
    page,
    bundleText({
      canonicalJson: FIXTURE_ENTITY_STATE_CHANGE_JSON.replace('offline', 'operational'),
    }),
  );
  await page.getByRole('button', { name: 'Check on Base Sepolia' }).click();
  await expect(page.getByRole('heading', { name: 'Result: Does not match' })).toBeVisible();
  await expect(page.getByText('The record has changed since it was hashed.')).toBeVisible();
  await expect(page.getByText('Verified', { exact: false })).toHaveCount(0);
  expect(traffic.rpc).toEqual([]);
  expect(supabaseRequestsSeenByServer()).toEqual([]);
});

test('a bundle for another network is rejected', async ({ page }) => {
  const traffic = await openVerifier(page);
  await load(page, bundleText({ chainId: 1 }));
  await page.getByRole('button', { name: 'Check on Base Sepolia' }).click();
  await expect(page.getByRole('heading', { name: 'Result: Could not check' })).toBeVisible();
  await expect(page.getByText(/different network than Base Sepolia/)).toBeVisible();
  expect(traffic.rpc).toEqual([]);
});

test('an anchor that the chain does not hold is reported as not found', async ({ page }) => {
  const traffic = await openVerifier(page);
  await load(page, bundleText({ submitter: '0x1111111111111111111111111111111111111111' }));
  await page.getByRole('button', { name: 'Check on Base Sepolia' }).click();
  await expect(page.getByRole('heading', { name: 'Result: Not found on chain' })).toBeVisible();
  expect(traffic.blockedSupabase).toEqual([]);
});
