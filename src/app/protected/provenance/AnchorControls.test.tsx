// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerifyEventInput, VerifyResult } from '../../../core/events';
import { ok } from '../../../core/result';
import type { AnchorTx, ProvenanceEvent } from '../../../core/model/types';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
  useProtectedStores,
  type ProtectedStores,
} from '../../../state';
import { TEST_USER, createFakeCloudBackend } from '../../../testing/fakeCloud';
import {
  FIXTURE_ENTITY_STATE_CHANGE_HASH,
  FIXTURE_ENTITY_STATE_CHANGE_JSON,
  FIXTURE_SALT,
} from '../../../testing/eventFixtures';
import {
  ACCOUNT,
  CONTRACT,
  TX_HASH,
  failWith,
  fakeChain,
  type FakeChain,
} from '../../../testing/wallet/fakeAnchorChain';
import { MockProvider } from '../../../testing/wallet/mockProvider';
import ProvenanceView from '../Provenance';
import { AnchorEnvironmentContext, type AnchorEnvironment } from './anchorEnvironment';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const held: { stores: ProtectedStores | null } = { stores: null };
function Probe() {
  const stores = useProtectedStores();
  useEffect(() => {
    held.stores = stores;
  }, [stores]);
  return null;
}
const stores = (): ProtectedStores => {
  if (!held.stores) throw new Error('no stores');
  return held.stores;
};

let chain: FakeChain;
let online = true;
let cloud = createFakeCloudBackend().cloud;
beforeEach(() => {
  chain = fakeChain();
  cloud = createFakeCloudBackend().cloud;
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  window.history.replaceState(null, '', '/app/provenance');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const verifier: { run: (input: VerifyEventInput) => Promise<VerifyResult> } = {
  run: () => Promise.reject(new Error('verify was not scripted')),
};
const available: () => AnchorEnvironment = () => ({
  available: true,
  createChain: () => chain,
  createVerifier: () => (input) => verifier.run(input),
});

function setup(env: AnchorEnvironment = available()) {
  return render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated(TEST_USER))}>
      <ProtectedStoresProvider cloud={cloud}>
        <ProtectedStoresGate>
          <Probe />
          <AnchorEnvironmentContext value={env}>
            <main>
              <ProvenanceView />
            </main>
          </AnchorEnvironmentContext>
        </ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
}

async function seed(): Promise<ProvenanceEvent> {
  const saved = await stores().repositories.provenance.appendEvent({
    id: EVENT_ID,
    type: 'entity_state_change',
    worldId: null,
    entityKey: 'a',
    schemaVersion: 1,
    canonicalJson: FIXTURE_ENTITY_STATE_CHANGE_JSON,
    salt: FIXTURE_SALT,
    eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
  });
  if (!saved.ok) throw new Error(`seed ${saved.error.kind}`);
  return saved.value;
}

async function connect(provider = new MockProvider({ accounts: [ACCOUNT] })) {
  await act(async () => {
    await stores().wallet.connect({
      id: 'w',
      name: 'Mock wallet',
      icon: null,
      rdns: null,
      source: 'eip6963',
      provider,
    });
  });
  return provider;
}

const card = () => screen.findByTestId('event-card');
const submitButton = () =>
  screen.findByRole('button', { name: /Submit to Base Sepolia|Try again/ });

async function open() {
  setup();
  await screen.findByTestId('no-events');
  await seed();
  // Load the saved record into the view: a re-list happens on mount only, so remount.
  cleanup();
  setup();
  return card();
}

describe('Submit without a wallet', () => {
  it('is disabled, says a wallet is needed, and everything else stays available', async () => {
    await open();
    expect((await submitButton()).hasAttribute('disabled')).toBe(true);
    const reasons = screen.getByTestId('submit-reasons').textContent;
    expect(reasons).toMatch(/needs a connected wallet/);
    expect(reasons).toMatch(/create, keep, export and check records without one/);
    // Export and delete are unaffected by the missing wallet.
    expect(screen.getByRole('button', { name: /Delete provenance record/ })).toBeTruthy();
    expect(chain.log).toEqual([]);
  });

  it('is disabled with a reason when the contract is not configured', async () => {
    setup({ available: false, reason: 'Anchoring is not available: not configured.' });
    await screen.findByTestId('no-events');
    await seed();
    cleanup();
    setup({ available: false, reason: 'Anchoring is not available: not configured.' });
    await card();
    await connect();
    expect((await submitButton()).hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('submit-reasons').textContent).toMatch(/not configured/);
  });

  it('is disabled with a reason when offline, and sends nothing', async () => {
    await open();
    await connect();
    online = false;
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await waitFor(async () => {
      expect((await submitButton()).hasAttribute('disabled')).toBe(true);
    });
    expect(screen.getByTestId('submit-reasons').textContent).toMatch(/You are offline/);
    expect(chain.log).toEqual([]);
  });
});

describe('when the cloud service is unreachable', () => {
  it('uses the cloud-unavailable wording on Submit, and sends nothing', async () => {
    await open();
    await connect();
    act(() => {
      stores().sync.setState((s) => ({ ...s, status: 'cloud_unavailable' }));
    });
    await waitFor(async () => {
      expect((await submitButton()).hasAttribute('disabled')).toBe(true);
    });
    expect(screen.getByTestId('submit-reasons').textContent).toBe(
      'The cloud service is unavailable. Submitting to Base Sepolia needs the service.',
    );
    expect(chain.log).toEqual([]);
  });
});

describe('Submit with a wallet', () => {
  it('never asks the wallet before the user confirms the dialog, then sends exactly once', async () => {
    const user = userEvent.setup();
    await open();
    await connect();
    await user.click(await submitButton());

    const dialog = await screen.findByTestId('presign-dialog');
    // The checks and the simulation ran. The wallet was not asked.
    expect(chain.log).toEqual(['rpcChainId', 'hasContractCode', 'walletChainId', 'simulate']);
    expect(within(dialog).getByTestId('presign-statement').textContent).toBe(
      'Only this hash and your wallet address become public.',
    );
    expect(within(dialog).getByTestId('presign-hash').textContent).toBe(
      FIXTURE_ENTITY_STATE_CHANGE_HASH,
    );
    expect(within(dialog).getByTestId('presign-account').textContent).toBe(ACCOUNT);
    expect(dialog.textContent).toMatch(/Base Sepolia \(chain id 84532\)/);
    const contractLink = within(dialog).getByRole('link', { name: new RegExp(CONTRACT) });
    expect(contractLink.getAttribute('href')).toBe(
      `https://sepolia.basescan.org/address/${CONTRACT}`,
    );
    expect(contractLink.getAttribute('rel')).toBe('noopener noreferrer');
    expect(chain.log).not.toContain('send');

    await user.click(within(dialog).getByRole('button', { name: 'Confirm and open my wallet' }));
    await waitFor(() => {
      expect(screen.getByTestId('status-chip').textContent).toBe('Confirmed');
    });
    expect(chain.log.filter((l) => l === 'send')).toHaveLength(1);

    const tx = screen.getByTestId('transaction');
    expect(within(tx).getByTestId('tx-hash').textContent).toBe(TX_HASH);
    expect(tx.textContent).toMatch(/Confirmed in block 77/);
    expect(tx.textContent).toMatch(/Base Sepolia \(chain id 84532\)/);
    for (const link of within(tx).getAllByRole('link')) {
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('href')).toMatch(/^https:\/\/sepolia\.basescan\.org\//);
    }
    expect(
      within(tx)
        .getByRole('link', { name: /View on Basescan/ })
        .getAttribute('href'),
    ).toBe(`https://sepolia.basescan.org/tx/${TX_HASH}`);
    // The fact is stored, as the repository returns it.
    const stored = await stores().repositories.provenance.getEvent(EVENT_ID);
    expect(stored.ok && stored.value.transactions[0]).toMatchObject({
      txHash: TX_HASH,
      receipt: 'success',
      blockNumber: '77',
    });
    // The submit control is gone once the event is confirmed.
    expect(screen.queryByRole('button', { name: /Submit to Base Sepolia/ })).toBeNull();
  });

  it('cancelling the dialog sends nothing', async () => {
    const user = userEvent.setup();
    await open();
    await connect();
    await user.click(await submitButton());
    await user.click(
      within(await screen.findByTestId('presign-dialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByTestId('presign-dialog')).toBeNull();
    expect(chain.log).not.toContain('send');
    expect((await submitButton()).hasAttribute('disabled')).toBe(false);
  });

  it('shows the rejection as neutral and offers to try again', async () => {
    const user = userEvent.setup();
    await open();
    await connect();
    chain.script.send = () => Promise.resolve(failWith('user_rejected'));
    await user.click(await submitButton());
    await user.click(await screen.findByRole('button', { name: 'Confirm and open my wallet' }));
    expect((await screen.findByTestId('anchor-notice')).textContent).toMatch(/You declined/);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByTestId('status-chip').textContent).toBe('Local only');
    expect(screen.queryByTestId('transaction')).toBeNull();
  });

  it('points to faucet guidance on insufficient funds', async () => {
    const user = userEvent.setup();
    await open();
    await connect();
    chain.script.send = () => Promise.resolve(failWith('insufficient_funds'));
    await user.click(await submitButton());
    await user.click(await screen.findByRole('button', { name: 'Confirm and open my wallet' }));
    const notice = await screen.findByTestId('anchor-notice');
    expect(notice.textContent).toMatch(/faucet/);
    expect(within(notice).getByRole('link').getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('shows a simulation revert before any dialog', async () => {
    const user = userEvent.setup();
    await open();
    await connect();
    chain.script.simulate = failWith('already_anchored');
    await user.click(await submitButton());
    expect((await screen.findByTestId('anchor-notice')).textContent).toMatch(/already confirmed/);
    expect(screen.queryByTestId('presign-dialog')).toBeNull();
    expect(chain.log).not.toContain('send');
  });

  it('shows the hash prominently, with copy, when saving it fails after the broadcast', async () => {
    const user = userEvent.setup();
    await open();
    await connect();
    const repo = stores().repositories.provenance;
    const add = vi
      .spyOn(repo, 'addTransaction')
      .mockResolvedValue({ ok: false, error: { kind: 'unavailable', message: 'down' } });
    await user.click(await submitButton());
    await user.click(await screen.findByRole('button', { name: 'Confirm and open my wallet' }));
    const notice = await screen.findByTestId('unsaved-transaction');
    expect(notice.getAttribute('role')).toBe('alert');
    expect(within(notice).getByTestId('unsaved-hash').textContent).toBe(TX_HASH);
    expect(within(notice).getByRole('button', { name: 'Copy transaction hash' })).toBeTruthy();
    expect(notice.textContent).toMatch(/not shown as local while the transaction exists/);
    expect(add).toHaveBeenCalledTimes(2);

    // Saving works again: the notice goes and the receipt is read.
    add.mockRestore();
    await user.click(within(notice).getByRole('button', { name: 'Try saving again' }));
    await waitFor(() => {
      expect(screen.queryByTestId('unsaved-transaction')).toBeNull();
    });
    await waitFor(() => {
      expect(screen.getByTestId('status-chip').textContent).toBe('Confirmed');
    });
  });

  it('keeps the transaction submitted when the receipt is not there yet and checks again on request', async () => {
    const user = userEvent.setup();
    await open();
    await connect();
    chain.script.receipt = ok(null);
    await user.click(await submitButton());
    await user.click(await screen.findByRole('button', { name: 'Confirm and open my wallet' }));
    await waitFor(() => {
      expect(screen.getByTestId('status-chip').textContent).toBe('Submitted');
    });
    expect(screen.queryByRole('button', { name: /Submit to Base Sepolia/ })).toBeNull();
    chain.script.receipt = ok({ status: 'success', blockNumber: 90n, from: ACCOUNT, to: CONTRACT });
    await user.click(screen.getByRole('button', { name: 'Check receipt again' }));
    await waitFor(() => {
      expect(screen.getByTestId('status-chip').textContent).toBe('Confirmed');
    });
  });

  it('has no accessibility violations with the dialog open', async () => {
    const user = userEvent.setup();
    const view = await (async () => {
      await open();
      return { container: document.body };
    })();
    await connect();
    await user.click(await submitButton());
    await screen.findByTestId('presign-dialog');
    const results = await axe.run(view.container);
    expect(results.violations).toEqual([]);
  });
});

describe('after a reload', () => {
  const pending = (over: Partial<AnchorTx> = {}): AnchorTx => ({
    id: '22222222-2222-4222-8222-222222222222',
    txHash: TX_HASH,
    chainId: 84532,
    contract: CONTRACT,
    submitter: ACCOUNT,
    submittedAt: Math.floor(Date.now() / 1000) - 30,
    receipt: 'pending',
    ...over,
  });

  it('reads the receipt of a stored pending transaction without any wallet', async () => {
    setup();
    await screen.findByTestId('no-events');
    await seed();
    await stores().repositories.provenance.addTransaction(EVENT_ID, pending());
    cleanup();
    setup();
    await waitFor(() => {
      expect(screen.getByTestId('status-chip').textContent).toBe('Confirmed');
    });
    expect(chain.log).not.toContain('send');
  });
});

describe('Check on-chain (own record)', () => {
  const confirmed = (over: Partial<AnchorTx> = {}): AnchorTx => ({
    id: '33333333-3333-4333-8333-333333333333',
    txHash: TX_HASH,
    chainId: 84532,
    contract: CONTRACT,
    submitter: ACCOUNT,
    submittedAt: Math.floor(Date.now() / 1000) - 60,
    receipt: 'success',
    blockNumber: '70',
    ...over,
  });
  const subject = (input: VerifyEventInput) => ({
    eventHash: input.eventHash,
    submitter: input.submitter,
    contract: input.contract,
    chainId: input.chainId,
  });
  const matchOf = (input: VerifyEventInput): VerifyResult => ({
    ...subject(input),
    result: 'match',
    onchainTimestamp: '1700000123',
    blockNumber: '901',
    contractSource: 'config',
  });

  async function openConfirmed(tx: AnchorTx | null = confirmed()) {
    setup();
    await screen.findByTestId('no-events');
    await seed();
    if (tx) await stores().repositories.provenance.addTransaction(EVENT_ID, tx);
    cleanup();
    setup();
    await card();
  }

  it('is disabled with a reason for a record with no transaction', async () => {
    await openConfirmed(null);
    expect(screen.getByRole('button', { name: 'Check on-chain' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(screen.getByTestId('verify-reasons').textContent).toMatch(/has no transaction/);
  });

  it('is disabled with a reason offline, and reads nothing', async () => {
    const run = vi.fn(verifier.run);
    verifier.run = run;
    await openConfirmed();
    online = false;
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Check on-chain' }).hasAttribute('disabled')).toBe(
        true,
      );
    });
    expect(screen.getByTestId('verify-reasons').textContent).toMatch(/You are offline/);
    expect(run).not.toHaveBeenCalled();
  });

  it('records a match from the contract read and then shows the verified status with its meaning', async () => {
    const user = userEvent.setup();
    const inputs: VerifyEventInput[] = [];
    verifier.run = (input) => {
      inputs.push(input);
      return Promise.resolve(matchOf(input));
    };
    await openConfirmed();
    expect(screen.getByTestId('status-chip').textContent).toBe('Confirmed');
    await user.click(screen.getByRole('button', { name: 'Check on-chain' }));
    const result = await screen.findByTestId('verify-result');
    expect(result.getAttribute('data-result')).toBe('match');
    expect(screen.getByTestId('verify-headline').textContent).toMatch(
      /^Verified at \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC against block 901$/,
    );
    expect(screen.getByTestId('verify-block-time').textContent).toBe('2023-11-14 22:15:23 UTC');
    expect(screen.getByTestId('verify-submitter').textContent).toBe('0xabcd...ef01');
    expect(screen.getByTestId('verify-meaning').textContent).toMatch(
      /does not prove that the content of the record is true, or that the real-world event it describes happened/,
    );
    // The check used the stored transaction's facts, not the wallet.
    expect(inputs[0]).toMatchObject({ submitter: ACCOUNT, contract: CONTRACT, chainId: 84532 });
    await waitFor(() => {
      expect(screen.getByTestId('status-chip').textContent).toBe('Verified');
    });
    const stored = await stores().repositories.provenance.getEvent(EVENT_ID);
    expect(stored.ok && stored.value.verifications[0]).toMatchObject({
      result: 'match',
      blockNumber: '901',
      onchainTimestamp: '1700000123',
    });
  });

  it('records not found and keeps the confirmed status', async () => {
    const user = userEvent.setup();
    verifier.run = (input) =>
      Promise.resolve({
        ...subject(input),
        result: 'not_found',
        blockNumber: '905',
        message: 'This submitter has not anchored this hash on this contract.',
      });
    await openConfirmed();
    await user.click(screen.getByRole('button', { name: 'Check on-chain' }));
    expect((await screen.findByTestId('verify-headline')).textContent).toBe(
      'Not found on chain, checked against block 905',
    );
    expect(screen.getByTestId('verify-meaning')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByTestId('status-chip').textContent).toBe('Confirmed');
    });
    expect(screen.getByText('Last check: not_found')).toBeTruthy();
  });

  it('shows a failed read without saving anything or claiming a result', async () => {
    const user = userEvent.setup();
    verifier.run = (input) =>
      Promise.resolve({
        ...subject(input),
        result: 'error',
        reason: 'rpc_error',
        message: 'The Base Sepolia RPC endpoint could not be reached or returned an error.',
      });
    await openConfirmed();
    await user.click(screen.getByRole('button', { name: 'Check on-chain' }));
    expect((await screen.findByTestId('verify-headline')).textContent).toBe('Could not check');
    expect(screen.getByTestId('status-chip').textContent).toBe('Confirmed');
    const stored = await stores().repositories.provenance.getEvent(EVENT_ID);
    expect(stored.ok && stored.value.verifications).toEqual([]);
  });
});
