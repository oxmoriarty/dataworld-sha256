// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DiscoveredWallet } from '../adapters/chain/walletDiscovery';
import { MockProvider, MockWindow, ICON } from '../testing/wallet/mockProvider';
import { createProtectedStores, createProtectedStoresManager } from './protectedStores';
import { createSessionStore, sessionActions } from './session';
import { useStoreSelector } from './useStoreSelector';
import { createWalletStore } from './wallet';

afterEach(() => {
  vi.restoreAllMocks();
});

const wallet = (provider: MockProvider): DiscoveredWallet => ({
  id: 'w1',
  name: 'Wallet One',
  icon: ICON,
  rdns: null,
  source: 'eip6963',
  provider,
});

function newStore(win = new MockWindow()) {
  return {
    win,
    store: createWalletStore({
      discoveryEnv: win,
      discoveryOptions: {
        windowMs: 0,
        setTimer: (fn) => {
          queueMicrotask(fn);
        },
      },
    }),
  };
}

describe('wallet store', () => {
  it('creating it touches no provider, window listener or event', () => {
    const { win, store } = newStore();
    win.ethereum = new MockProvider();
    expect(store.getState()).toEqual({ status: 'disconnected' });
    expect(win.addCalls).toBe(0);
    expect(win.dispatched).toEqual([]);
    expect((win.ethereum as MockProvider).requests).toEqual([]);
  });

  it('discovery runs only when discover() is called', async () => {
    const { win, store } = newStore();
    await store.discover();
    expect(win.dispatched).toEqual(['eip6963:requestProvider']);
  });

  it('a reload (a new store) starts disconnected, whatever the old one held', async () => {
    const first = newStore();
    await first.store.connect(wallet(new MockProvider()));
    expect(first.store.getState().status).toBe('connected');
    const second = newStore();
    expect(second.store.getState()).toEqual({ status: 'disconnected' });
  });

  it('destroy drops the provider listeners', async () => {
    const { store } = newStore();
    const p = new MockProvider();
    await store.connect(wallet(p));
    store.destroy();
    expect(p.listenerCount()).toBe(0);
    expect(store.isDestroyed()).toBe(true);
  });

  it('can be read from React and re-renders on wallet events', async () => {
    const { store } = newStore();
    const p = new MockProvider();
    function Chip() {
      const state = useStoreSelector(store, (s) => s);
      return (
        <p>{state.status === 'disconnected' ? 'none' : `${state.status}:${state.wallet.name}`}</p>
      );
    }
    render(<Chip />);
    expect(screen.getByText('none')).toBeTruthy();
    await act(async () => {
      await store.connect(wallet(p));
    });
    expect(screen.getByText('connected:Wallet One')).toBeTruthy();
    act(() => {
      p.emit('chainChanged', '0x1');
    });
    expect(screen.getByText('wrong_network:Wallet One')).toBeTruthy();
    act(() => {
      store.reset();
    });
    expect(screen.getByText('none')).toBeTruthy();
  });
});

describe('wallet state is reset when the session ends (R-9.5 AC6)', () => {
  async function signedInWithWallet() {
    const session = createSessionStore(sessionActions.authenticated('A'));
    const manager = createProtectedStoresManager(session, (userId) =>
      createProtectedStores(userId),
    );
    manager.start();
    const stores = manager.getSnapshot();
    if (!stores) throw new Error('expected stores');
    const provider = new MockProvider();
    await stores.wallet.connect(wallet(provider));
    expect(stores.wallet.getState().status).toBe('connected');
    return { session, manager, stores, provider };
  }

  it.each([
    ['logout', sessionActions.unauthenticated()],
    ['expiry', sessionActions.expired('A')],
    ['a different user', sessionActions.authenticated('B')],
  ])('%s disconnects, removes listeners and never calls the wallet', async (_n, next) => {
    const { session, stores, provider } = await signedInWithWallet();
    const calls = provider.requests.length;
    session.setState(next);
    expect(stores.wallet.getState()).toEqual({ status: 'disconnected' });
    expect(provider.listenerCount()).toBe(0);
    expect(provider.requests.length).toBe(calls);
  });

  it('the next user does not inherit the connection', async () => {
    const { session, manager } = await signedInWithWallet();
    session.setState(sessionActions.authenticated('B'));
    expect(manager.getSnapshot()?.wallet.getState()).toEqual({ status: 'disconnected' });
  });
});

describe('no address is persisted (R-9.5 AC4)', () => {
  it('connect, chain switch, events and disconnect write to no browser store', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const cookie = vi.spyOn(document, 'cookie', 'set');
    const idbOpen = vi.fn();
    vi.stubGlobal('indexedDB', { open: idbOpen, deleteDatabase: idbOpen });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const { store } = newStore();
    const p = new MockProvider({ chainId: '0x1' });
    await store.connect(wallet(p));
    await store.ensureBaseSepolia();
    p.emit('accountsChanged', ['0x1111111111111111111111111111111111111111']);
    await store.disconnect({ revokePermissions: true });

    expect(setItem).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
    expect(idbOpen).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  const WALLET_SOURCES = [
    'src/adapters/chain/eip1193.ts',
    'src/adapters/chain/walletDiscovery.ts',
    'src/adapters/chain/walletSession.ts',
    'src/state/wallet.ts',
  ];
  const root = path.resolve(import.meta.dirname, '../..');

  it.each(WALLET_SOURCES)('%s has no storage, network or repository reference', (file) => {
    const source = readFileSync(path.join(root, file), 'utf8')
      // Comments may name what the module avoids.
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(source).not.toMatch(
      /localStorage|sessionStorage|indexedDB|document\.cookie|\bfetch\(|XMLHttpRequest|sendBeacon|BroadcastChannel/,
    );
    const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1] ?? '');
    for (const spec of imports) {
      expect(spec).not.toMatch(
        /adapters\/(local|cloud|memory|storage)|services\/(repositories|sync|localData|auth)|idb|supabase|state\/(provenance|world|sync)/,
      );
    }
  });
});
