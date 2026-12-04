// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
} from '../../state';
import { ICON, MockProvider, RpcFailure } from '../../testing/wallet/mockProvider';
import { WalletChip } from '../shell/WalletChip';
import { WalletPanel } from './WalletPanel';

const A1 = '0xabcdef0123456789abcdef0123456789abcdef01';
const announced: { uuid: string; name: string; provider: MockProvider }[] = [];
let requestEvents = 0;
const onRequest = (): void => {
  requestEvents += 1;
  for (const w of announced) {
    window.dispatchEvent(
      new CustomEvent('eip6963:announceProvider', {
        detail: {
          info: { uuid: w.uuid, name: w.name, icon: ICON, rdns: `x.${w.uuid}` },
          provider: w.provider,
        },
      }),
    );
  }
};

beforeEach(() => {
  announced.length = 0;
  requestEvents = 0;
  window.addEventListener('eip6963:requestProvider', onRequest);
});
afterEach(() => {
  cleanup();
  window.removeEventListener('eip6963:requestProvider', onRequest);
  Reflect.deleteProperty(window, 'ethereum');
});

function app(ui: React.ReactNode) {
  return render(
    <SessionStoreProvider store={createSessionStore(sessionActions.authenticated('u1'))}>
      <ProtectedStoresProvider>
        <ProtectedStoresGate>{ui}</ProtectedStoresGate>
      </ProtectedStoresProvider>
    </SessionStoreProvider>,
  );
}

describe('WalletPanel', () => {
  it('does nothing on load: no discovery, no provider read, no request', () => {
    const reads = vi.fn();
    Object.defineProperty(window, 'ethereum', { configurable: true, get: reads });
    app(<WalletPanel />);
    expect(screen.getByTestId('wallet-state').textContent).toBe('Not connected');
    expect(requestEvents).toBe(0);
    expect(reads).not.toHaveBeenCalled();
  });

  it('says so when no wallet is found, and offers nothing else', async () => {
    const user = userEvent.setup();
    app(<WalletPanel />);
    await user.click(screen.getByRole('button', { name: 'Connect wallet' }));
    expect(await screen.findByTestId('no-wallet')).toBeTruthy();
    expect(screen.getByTestId('no-wallet').textContent).toMatch(/keeps working without one/);
  });

  it('lets the user choose between wallets by name, then asks only for accounts and the chain id', async () => {
    const one = new MockProvider({ accounts: [A1] });
    const two = new MockProvider({ accounts: [A1] });
    announced.push({ uuid: 'one', name: 'Wallet One', provider: one });
    announced.push({ uuid: 'two', name: 'Wallet Two', provider: two });
    const user = userEvent.setup();
    app(<WalletPanel />);
    await user.click(screen.getByRole('button', { name: 'Connect wallet' }));
    const group = await screen.findByRole('group', { name: 'Choose a wallet' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Wallet One', 'Wallet Two']);
    // Discovery asked nobody for anything.
    expect(one.requests).toEqual([]);
    expect(two.requests).toEqual([]);
    await user.click(within(group).getByRole('button', { name: 'Wallet Two' }));
    await waitFor(() => {
      expect(screen.getByTestId('wallet-state').textContent).toBe('Connected');
    });
    expect(two.methods).toEqual(['eth_requestAccounts', 'eth_chainId']);
    expect(one.requests).toEqual([]);
    expect(screen.getByTestId('wallet-address').textContent).toBe('0xabcd...ef01');
    expect(screen.getByTestId('wallet-network').textContent).toBe('Base Sepolia (chain id 84532)');
    // A key or phrase has nowhere to go.
    expect(document.querySelectorAll('input, textarea')).toHaveLength(0);
  });

  it('falls back to window.ethereum', async () => {
    const provider = new MockProvider({ accounts: [A1] });
    Object.defineProperty(window, 'ethereum', { configurable: true, value: provider });
    const user = userEvent.setup();
    app(<WalletPanel />);
    await user.click(screen.getByRole('button', { name: 'Connect wallet' }));
    await user.click(await screen.findByRole('button', { name: 'Browser wallet' }));
    await waitFor(() => {
      expect(screen.getByTestId('wallet-state').textContent).toBe('Connected');
    });
  });

  it('shows a rejected connection as a neutral message and stays disconnected', async () => {
    const provider = new MockProvider({
      handlers: {
        eth_requestAccounts: () => {
          throw new RpcFailure(4001, 'User rejected');
        },
      },
    });
    announced.push({ uuid: 'one', name: 'Wallet One', provider });
    const user = userEvent.setup();
    app(<WalletPanel />);
    await user.click(screen.getByRole('button', { name: 'Connect wallet' }));
    await user.click(await screen.findByRole('button', { name: 'Wallet One' }));
    expect((await screen.findByTestId('wallet-message')).textContent).toMatch(/declined/);
    expect(screen.getByTestId('wallet-state').textContent).toBe('Not connected');
  });

  it('explains the network requirement and switches only on request', async () => {
    const provider = new MockProvider({ accounts: [A1], chainId: '0x1' });
    announced.push({ uuid: 'one', name: 'Wallet One', provider });
    const user = userEvent.setup();
    app(<WalletPanel />);
    await user.click(screen.getByRole('button', { name: 'Connect wallet' }));
    await user.click(await screen.findByRole('button', { name: 'Wallet One' }));
    const box = await screen.findByTestId('network-switch');
    expect(box.textContent).toMatch(/Base Sepolia \(chain id 84532\) is required/);
    expect(box.textContent).toMatch(/does not move any funds/);
    expect(provider.methods).not.toContain('wallet_switchEthereumChain');
    await user.click(within(box).getByRole('button', { name: 'Switch to Base Sepolia' }));
    await waitFor(() => {
      expect(screen.getByTestId('wallet-state').textContent).toBe('Connected');
    });
    expect(provider.methods).toContain('wallet_switchEthereumChain');
    expect(provider.methods).not.toContain('eth_sendTransaction');
  });

  it('disconnects, and says what revoking can and cannot do', async () => {
    const provider = new MockProvider({ accounts: [A1] });
    announced.push({ uuid: 'one', name: 'Wallet One', provider });
    const user = userEvent.setup();
    app(<WalletPanel />);
    await user.click(screen.getByRole('button', { name: 'Connect wallet' }));
    await user.click(await screen.findByRole('button', { name: 'Wallet One' }));
    await screen.findByRole('button', { name: 'Disconnect' });
    await user.click(screen.getByRole('button', { name: 'Disconnect and revoke access' }));
    expect((await screen.findByTestId('wallet-message')).textContent).toMatch(
      /does not offer to revoke access/,
    );
    expect(screen.getByTestId('wallet-state').textContent).toBe('Not connected');
    expect(provider.listenerCount()).toBe(0);
  });

  it('has no accessibility violations', async () => {
    const provider = new MockProvider({ accounts: [A1] });
    announced.push({ uuid: 'one', name: 'Wallet One', provider });
    const user = userEvent.setup();
    const { container } = app(<WalletPanel />);
    await user.click(screen.getByRole('button', { name: 'Connect wallet' }));
    await user.click(await screen.findByRole('button', { name: 'Wallet One' }));
    await screen.findByRole('button', { name: 'Disconnect' });
    const results = await axe.run(container);
    expect(results.violations).toEqual([]);
  });
});

describe('WalletChip', () => {
  it('shows the state and opens the same panel', async () => {
    const provider = new MockProvider({ accounts: [A1] });
    announced.push({ uuid: 'one', name: 'Wallet One', provider });
    const user = userEvent.setup();
    app(<WalletChip chipClass="chip" />);
    expect(screen.getByText('Wallet: not connected')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Connect wallet' }));
    const dialog = screen.getByRole('dialog', { name: 'Wallet' });
    await user.click(await within(dialog).findByRole('button', { name: 'Connect wallet' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Wallet One' }));
    await waitFor(() => {
      expect(screen.getByText('Wallet: 0xabcd...ef01 on Base Sepolia')).toBeTruthy();
    });
    expect(provider.methods).toEqual(['eth_requestAccounts', 'eth_chainId']);
  });

  it('states that no wallet is connected without signed-in stores', () => {
    render(<WalletChip chipClass="chip" />);
    expect(screen.getByText('Wallet: not connected')).toBeTruthy();
  });
});
