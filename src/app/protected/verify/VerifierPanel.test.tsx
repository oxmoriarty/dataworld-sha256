// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChainRpc } from '../../../adapters/chain/publicClient';
import { viemKeccak256 } from '../../../adapters/chain/keccak';
import { verifyEvent } from '../../../adapters/chain/verifyEvent';
import {
  VERIFICATION_MEANING_TEXT,
  type VerifyEventInput,
  type VerifyResult,
} from '../../../core/events';
import {
  buildVerificationBundle,
  serializeVerificationBundle,
  type BundleInput,
} from '../../../core/verifier';
import {
  FIXTURE_ENTITY_STATE_CHANGE_HASH,
  FIXTURE_ENTITY_STATE_CHANGE_JSON,
  FIXTURE_SALT,
} from '../../../testing/eventFixtures';
import { VerifierPanel } from './VerifierPanel';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const CONTRACT = '0x1234567890abcdef1234567890abcdef12345678';
const SUBMITTER = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
const BUNDLE: BundleInput = {
  eventType: 'entity_state_change',
  canonicalJson: FIXTURE_ENTITY_STATE_CHANGE_JSON,
  salt: FIXTURE_SALT,
  eventHash: FIXTURE_ENTITY_STATE_CHANGE_HASH,
  chainId: 84532,
  contract: CONTRACT,
  submitter: SUBMITTER,
};

function bundleFile(overrides: Partial<BundleInput> = {}, name = 'bundle.json'): File {
  const built = buildVerificationBundle({ ...BUNDLE, ...overrides });
  if (!built.ok) throw new Error('fixture must build');
  return new File([serializeVerificationBundle(built.value)], name, { type: 'application/json' });
}

function rpc(overrides: Partial<ChainRpc> = {}): ChainRpc {
  return {
    getChainId: () => Promise.resolve(84532),
    getCode: () => Promise.resolve('0x6080'),
    getBlockNumber: () => Promise.resolve(777n),
    readAnchor: () => Promise.resolve([true, 1_700_000_100n]),
    ...overrides,
  };
}

function realVerify(chain: ChainRpc) {
  return (input: VerifyEventInput) =>
    verifyEvent(input, {
      rpc: chain,
      keccak256: viemKeccak256,
      config: { chainId: 84532, contract: CONTRACT },
    });
}

function renderPanel(props: Partial<Parameters<typeof VerifierPanel>[0]> = {}) {
  const user = userEvent.setup();
  render(<VerifierPanel unavailableReason={null} online verify={realVerify(rpc())} {...props} />);
  const upload = (file: File) =>
    user.upload(screen.getByLabelText('Verification bundle file'), file);
  const check = () => user.click(screen.getByRole('button', { name: 'Check on Base Sepolia' }));
  return { user, upload, check };
}

describe('VerifierPanel', () => {
  it('verifies a bundle: match, with submitter, block time, block and meaning text', async () => {
    const { upload, check } = renderPanel();
    await upload(bundleFile());
    expect(await screen.findByText('Bundle loaded')).toBeTruthy();
    await check();
    expect(await screen.findByRole('heading', { name: 'Result: Verified' })).toBeTruthy();
    expect(screen.getByText(/anchored this hash at 2023-11-14T22:15:00Z/)).toBeTruthy();
    expect(screen.getByText(/Checked against block 777/)).toBeTruthy();
    expect(screen.getAllByText(SUBMITTER).length).toBeGreaterThan(0);
    expect(screen.getByText(VERIFICATION_MEANING_TEXT)).toBeTruthy();
    const link = screen.getByRole('link', { name: CONTRACT });
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('a tampered payload gives a mismatch and no "Verified"', async () => {
    const { upload, check } = renderPanel();
    await upload(
      bundleFile({
        canonicalJson: FIXTURE_ENTITY_STATE_CHANGE_JSON.replace('offline', 'operational'),
      }),
    );
    await screen.findByText('Bundle loaded');
    await check();
    expect(await screen.findByRole('heading', { name: 'Result: Does not match' })).toBeTruthy();
    expect(screen.getByText('The record has changed since it was hashed.')).toBeTruthy();
    expect(document.body.textContent).not.toContain('Verified');
    expect(screen.getByText(VERIFICATION_MEANING_TEXT)).toBeTruthy();
  });

  it('a tampered salt gives a mismatch', async () => {
    const { upload, check } = renderPanel();
    await upload(bundleFile({ salt: `0x${'11'.repeat(32)}` }));
    await screen.findByText('Bundle loaded');
    await check();
    expect(await screen.findByRole('heading', { name: 'Result: Does not match' })).toBeTruthy();
  });

  it('a bundle for another network is rejected, with no RPC call', async () => {
    const getChainId = vi.fn(() => Promise.resolve(84532));
    const { upload, check } = renderPanel({ verify: realVerify(rpc({ getChainId })) });
    await upload(bundleFile({ chainId: 1 }));
    await screen.findByText('Bundle loaded');
    await check();
    expect(await screen.findByRole('heading', { name: 'Result: Could not check' })).toBeTruthy();
    expect(screen.getByText(/different network than Base Sepolia/)).toBeTruthy();
    expect(getChainId).not.toHaveBeenCalled();
  });

  it('an unknown contract is rejected', async () => {
    const { upload, check } = renderPanel();
    await upload(bundleFile({ contract: `0x${'9'.repeat(40)}` }));
    await screen.findByText('Bundle loaded');
    await check();
    expect(await screen.findByText(/different registry contract/)).toBeTruthy();
  });

  it('not found is reported as such', async () => {
    const { upload, check } = renderPanel({
      verify: realVerify(rpc({ readAnchor: () => Promise.resolve([false, 0n]) })),
    });
    await upload(bundleFile());
    await screen.findByText('Bundle loaded');
    await check();
    expect(await screen.findByRole('heading', { name: 'Result: Not found on chain' })).toBeTruthy();
  });

  it('an RPC failure is an error result, not a mismatch', async () => {
    const { upload, check } = renderPanel({
      verify: realVerify(rpc({ getBlockNumber: () => Promise.reject(new Error('down')) })),
    });
    await upload(bundleFile());
    await screen.findByText('Bundle loaded');
    await check();
    expect(await screen.findByRole('heading', { name: 'Result: Could not check' })).toBeTruthy();
    expect(screen.getByText(/could not be reached/)).toBeTruthy();
  });

  it('shows what is wrong with an invalid bundle, and never offers a check', async () => {
    const { upload } = renderPanel();
    await upload(new File(['{"format":"nope"}'], 'x.json', { type: 'application/json' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('cannot be used as a verification bundle');
    expect(screen.queryByRole('button', { name: 'Check on Base Sepolia' })).toBeNull();
  });

  it('rejects a bundle with a Supabase id field', async () => {
    const { upload } = renderPanel();
    const built = buildVerificationBundle(BUNDLE);
    if (!built.ok) throw new Error('fixture');
    const text = JSON.stringify({ ...built.value, worldId: 'w-1' });
    await upload(new File([text], 'x.json', { type: 'application/json' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'a field that a verification bundle does not have',
    );
  });

  it('rejects an oversized file without reading it', async () => {
    const { upload } = renderPanel();
    const big = new File(['x'], 'big.json', { type: 'application/json' });
    Object.defineProperty(big, 'size', { value: 2 * 1024 * 1024 });
    await upload(big);
    expect((await screen.findByRole('alert')).textContent).toContain('larger than 1 MB');
  });

  it('is disabled with a reason when the contract is not configured', async () => {
    const { upload } = renderPanel({ unavailableReason: 'Verification is not configured.' });
    await upload(bundleFile());
    await screen.findByText('Bundle loaded');
    expect(screen.getByText('Verification is not configured.')).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Check on Base Sepolia' }).disabled,
    ).toBe(true);
  });

  it('is disabled with a reason when offline', async () => {
    const { upload } = renderPanel({ online: false });
    await upload(bundleFile());
    await screen.findByText('Bundle loaded');
    expect(screen.getByText(/You are offline/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Check on Base Sepolia' }).disabled,
    ).toBe(true);
  });

  it('does nothing on the network until the user presses Check', async () => {
    const verify = vi.fn(realVerify(rpc()));
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { upload, check } = renderPanel({ verify });
    await upload(bundleFile());
    await screen.findByText('Bundle loaded');
    expect(verify).not.toHaveBeenCalled();
    await check();
    await waitFor(() => {
      expect(verify).toHaveBeenCalledTimes(1);
    });
    // Only the injected verifier ran: the panel itself makes no request.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('drops a late answer for a file that was replaced', async () => {
    let release: (r: VerifyResult) => void = () => undefined;
    const verify = vi.fn(
      () =>
        new Promise<VerifyResult>((resolve) => {
          release = resolve;
        }),
    );
    const { upload, check } = renderPanel({ verify });
    await upload(bundleFile());
    await screen.findByText('Bundle loaded');
    await check();
    await upload(bundleFile({}, 'second.json'));
    await screen.findByText('second.json');
    release({
      result: 'match',
      eventHash: BUNDLE.eventHash,
      submitter: SUBMITTER,
      contract: CONTRACT,
      chainId: 84532,
      onchainTimestamp: '1',
      blockNumber: '2',
      contractSource: 'config',
    });
    await Promise.resolve();
    expect(screen.queryByRole('heading', { name: /Result/ })).toBeNull();
  });

  it('an unexpected rejection shows a fixed message, not the error text', async () => {
    const verify = vi.fn(() => Promise.reject(new Error('secret-internal-detail')));
    const { upload, check } = renderPanel({ verify });
    await upload(bundleFile());
    await screen.findByText('Bundle loaded');
    await check();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('The check could not be completed. Try again in a moment.');
    expect(document.body.textContent).not.toContain('secret-internal-detail');
    expect(screen.queryByRole('heading', { name: /Result/ })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Check on Base Sepolia' }).hasAttribute('disabled'),
    ).toBe(false);
  });
});
