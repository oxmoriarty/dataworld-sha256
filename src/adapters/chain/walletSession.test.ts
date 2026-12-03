import { describe, expect, it, vi } from 'vitest';
import { MockProvider, MockWindow, RpcFailure, ICON } from '../../testing/wallet/mockProvider';
import { BASE_SEPOLIA_CHAIN_ID_HEX } from './config';
import type { DiscoveredWallet } from './walletDiscovery';
import { createWalletSession, type WalletSessionState } from './walletSession';

const ACCOUNT = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const LOWER = ACCOUNT.toLowerCase();

function wallet(provider: MockProvider, id = 'w1'): DiscoveredWallet {
  return { id, name: `Wallet ${id}`, icon: ICON, rdns: null, source: 'eip6963', provider };
}

function setup(win: MockWindow = new MockWindow()) {
  let state: WalletSessionState = { status: 'disconnected' };
  const history: string[] = [];
  const session = createWalletSession({
    state: {
      getState: () => state,
      setState: (next) => {
        state = next;
        history.push(next.status);
      },
    },
    discoveryEnv: win,
    discoveryOptions: {
      windowMs: 0,
      setTimer: (fn) => {
        queueMicrotask(fn);
      },
    },
  });
  return { session, win, history, state: () => state };
}

async function connected(provider = new MockProvider()) {
  const s = setup();
  const result = await s.session.connect(wallet(provider));
  return { ...s, provider, result };
}

describe('connect', () => {
  it('requests accounts and the chain id, and nothing else', async () => {
    const { provider, state, result } = await connected();
    expect(result.ok).toBe(true);
    expect(provider.methods).toEqual(['eth_requestAccounts', 'eth_chainId']);
    expect(state()).toMatchObject({
      status: 'connected',
      address: LOWER,
      chainId: 84532,
      wallet: { id: 'w1', name: 'Wallet w1' },
    });
  });

  it('passes through connecting', async () => {
    const { history } = await connected();
    expect(history).toEqual(['disconnected', 'connecting', 'connected']);
  });

  it('never sends a transaction or a signing request', async () => {
    const { provider, session } = await connected();
    await session.ensureBaseSepolia();
    await session.disconnect({ revokePermissions: true });
    for (const m of provider.methods) {
      expect(m).not.toMatch(/sendTransaction|sign|signTypedData|eth_sendRawTransaction/i);
    }
  });

  it('keeps the provider object out of state', async () => {
    const { state } = await connected();
    expect(JSON.stringify(state())).not.toContain('request');
    expect(Object.values(state())).not.toContain(expect.objectContaining({ request: 1 }));
  });

  it('on another network the state is wrong_network with the chain id', async () => {
    const { state, result } = await connected(new MockProvider({ chainId: '0x1' }));
    expect(result.ok).toBe(true);
    expect(state()).toMatchObject({ status: 'wrong_network', chainId: 1, address: LOWER });
  });

  it('an unreadable chain id is wrong_network with a null chain', async () => {
    const { state } = await connected(new MockProvider({ chainId: 'mainnet' }));
    expect(state()).toMatchObject({ status: 'wrong_network', chainId: null });
  });

  it('user rejection (4001) returns to disconnected with a neutral message', async () => {
    const p = new MockProvider({
      handlers: {
        eth_requestAccounts: () => {
          throw new RpcFailure(4001);
        },
      },
    });
    const { state, result } = await connected(p);
    expect(result).toMatchObject({ ok: false, error: { code: 'rejected' } });
    expect(state()).toEqual({ status: 'disconnected' });
    expect(p.listenerCount()).toBe(0);
  });

  it('an already open wallet request (-32002) is reported', async () => {
    const p = new MockProvider({
      handlers: {
        eth_requestAccounts: () => {
          throw new RpcFailure(-32002);
        },
      },
    });
    const { result } = await connected(p);
    expect(result).toMatchObject({ ok: false, error: { code: 'request_pending' } });
  });

  it.each([
    ['no account', [], 'no_account'],
    ['garbage', 'nope', 'bad_response'],
    ['bad address', ['0x12'], 'no_account'],
  ])('%s shares no usable account', async (_n, accounts, code) => {
    const p = new MockProvider({ handlers: { eth_requestAccounts: () => accounts } });
    const { state, result } = await connected(p);
    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(state()).toEqual({ status: 'disconnected' });
  });

  it('a second connect while connecting is refused', async () => {
    const s = setup();
    let release: (v: string[]) => void = () => undefined;
    const slow = new MockProvider({
      handlers: {
        eth_requestAccounts: () =>
          new Promise<string[]>((r) => {
            release = r;
          }),
      },
    });
    const first = s.session.connect(wallet(slow));
    const second = await s.session.connect(wallet(new MockProvider(), 'w2'));
    expect(second).toMatchObject({ ok: false, error: { code: 'busy' } });
    release([ACCOUNT]);
    expect((await first).ok).toBe(true);
  });

  it('error messages never include provider text', async () => {
    const p = new MockProvider({
      handlers: {
        eth_requestAccounts: () => {
          throw new RpcFailure(-32603, 'secret internal stack at /home/user');
        },
      },
    });
    const { result } = await connected(p);
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});

describe('ensureBaseSepolia', () => {
  it('switches with wallet_switchEthereumChain', async () => {
    const { provider, session, state } = await connected(new MockProvider({ chainId: '0x1' }));
    const r = await session.ensureBaseSepolia();
    expect(r.ok).toBe(true);
    expect(
      provider.requests.find((q) => q.method === 'wallet_switchEthereumChain')?.params,
    ).toEqual([{ chainId: BASE_SEPOLIA_CHAIN_ID_HEX }]);
    expect(state()).toMatchObject({ status: 'connected', chainId: 84532 });
  });

  it('adds the chain on 4902 and then reads the chain again', async () => {
    let added = false;
    const p = new MockProvider({
      chainId: '0x1',
      handlers: {
        wallet_switchEthereumChain: () => {
          if (!added) throw new RpcFailure(4902);
          return null;
        },
        wallet_addEthereumChain: () => {
          added = true;
          p.chainId = BASE_SEPOLIA_CHAIN_ID_HEX;
          return null;
        },
      },
    });
    const { session, state } = await connected(p);
    const r = await session.ensureBaseSepolia();
    expect(r.ok).toBe(true);
    expect(p.methods).toEqual([
      'eth_requestAccounts',
      'eth_chainId',
      'wallet_switchEthereumChain',
      'wallet_addEthereumChain',
      'eth_chainId',
    ]);
    const params = p.requests.find((q) => q.method === 'wallet_addEthereumChain')?.params as [
      Record<string, unknown>,
    ];
    expect(params[0]).toEqual({
      chainId: '0x14a34',
      chainName: 'Base Sepolia',
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: ['https://sepolia.base.org'],
      blockExplorerUrls: ['https://sepolia.basescan.org'],
    });
    expect(state()).toMatchObject({ status: 'connected' });
  });

  it('finds a 4902 nested in the error data', async () => {
    const p = new MockProvider({
      chainId: '0x1',
      handlers: {
        wallet_switchEthereumChain: () => {
          throw Object.assign(new Error('x'), {
            code: -32603,
            data: { originalError: { code: 4902 } },
          });
        },
        wallet_addEthereumChain: () => null,
      },
    });
    const { session } = await connected(p);
    await session.ensureBaseSepolia();
    expect(p.methods).toContain('wallet_addEthereumChain');
  });

  it('user rejecting the switch keeps wrong_network', async () => {
    const p = new MockProvider({
      chainId: '0x1',
      handlers: {
        wallet_switchEthereumChain: () => {
          throw new RpcFailure(4001);
        },
      },
    });
    const { session, state } = await connected(p);
    const r = await session.ensureBaseSepolia();
    expect(r).toMatchObject({ ok: false, error: { code: 'rejected' } });
    expect(state().status).toBe('wrong_network');
  });

  it('a wallet that claims success but stays on the wrong chain is reported', async () => {
    const p = new MockProvider({
      chainId: '0x1',
      handlers: { wallet_switchEthereumChain: () => null },
    });
    const { session, state } = await connected(p);
    const r = await session.ensureBaseSepolia();
    expect(r).toMatchObject({ ok: false, error: { code: 'switch_failed' } });
    expect(state().status).toBe('wrong_network');
  });

  it('refuses without a connection', async () => {
    const { session } = setup();
    expect(await session.ensureBaseSepolia()).toMatchObject({
      ok: false,
      error: { code: 'not_connected' },
    });
  });
});

describe('provider events', () => {
  it('chainChanged moves between connected and wrong_network', async () => {
    const { provider, state } = await connected();
    provider.emit('chainChanged', '0x1');
    expect(state()).toMatchObject({ status: 'wrong_network', chainId: 1 });
    provider.emit('chainChanged', '0x14a34');
    expect(state()).toMatchObject({ status: 'connected', chainId: 84532 });
    provider.emit('chainChanged', 12);
    expect(state()).toMatchObject({ status: 'wrong_network', chainId: null });
  });

  it('accountsChanged updates the address and keeps the chain', async () => {
    const { provider, state } = await connected();
    const other = '0x1111111111111111111111111111111111111111';
    provider.emit('accountsChanged', [other]);
    expect(state()).toMatchObject({ status: 'connected', address: other });
  });

  it('an accountsChanged during eth_chainId is not lost', async () => {
    const other = '0x1111111111111111111111111111111111111111';
    const s = setup();
    const p: MockProvider = new MockProvider({
      handlers: {
        eth_chainId: () => {
          p.emit('accountsChanged', [other]);
          return '0x14a34';
        },
      },
    });
    const result = await s.session.connect(wallet(p));
    expect(result.ok).toBe(true);
    expect(s.state()).toMatchObject({ status: 'connected', address: other });
  });

  it('an accountsChanged with no accounts during eth_chainId disconnects', async () => {
    const s = setup();
    const p: MockProvider = new MockProvider({
      handlers: {
        eth_chainId: () => {
          p.emit('accountsChanged', []);
          return '0x14a34';
        },
      },
    });
    const result = await s.session.connect(wallet(p));
    expect(result).toMatchObject({ ok: false, error: { code: 'no_account' } });
    expect(s.state()).toEqual({ status: 'disconnected' });
  });

  it('an accountsChanged during the network switch keeps the new address', async () => {
    const other = '0x1111111111111111111111111111111111111111';
    const s = setup();
    const p: MockProvider = new MockProvider({
      chainId: '0x1',
      handlers: {
        wallet_switchEthereumChain: () => {
          p.emit('accountsChanged', [other]);
          p.chainId = BASE_SEPOLIA_CHAIN_ID_HEX;
          return null;
        },
      },
    });
    await s.session.connect(wallet(p));
    const result = await s.session.ensureBaseSepolia();
    expect(result.ok).toBe(true);
    expect(s.state()).toMatchObject({ status: 'connected', address: other, chainId: 84532 });
  });

  it('accountsChanged with no accounts disconnects and removes listeners', async () => {
    const { provider, state } = await connected();
    provider.emit('accountsChanged', []);
    expect(state()).toEqual({ status: 'disconnected' });
    expect(provider.listenerCount()).toBe(0);
  });

  it('the provider disconnect event disconnects', async () => {
    const { provider, state } = await connected();
    provider.emit('disconnect', { code: 4900 });
    expect(state()).toEqual({ status: 'disconnected' });
  });

  it('works with a provider that has no event API', async () => {
    const { state } = await connected(new MockProvider({ noEvents: true }));
    expect(state().status).toBe('connected');
  });
});

describe('disconnect', () => {
  it('drops state, listeners and the provider reference', async () => {
    const { provider, session, state } = await connected();
    expect(provider.listenerCount()).toBe(3);
    const outcome = await session.disconnect();
    expect(outcome).toBe('not_requested');
    expect(state()).toEqual({ status: 'disconnected' });
    expect(provider.listenerCount()).toBe(0);
    expect(session.getProvider()).toBeNull();
    expect(provider.methods).not.toContain('wallet_revokePermissions');
    // Late events from the old provider are ignored.
    provider.emit('chainChanged', '0x1');
    expect(state()).toEqual({ status: 'disconnected' });
  });

  it('optionally revokes the site permission', async () => {
    const p = new MockProvider({ handlers: { wallet_revokePermissions: () => null } });
    const { session, state } = await connected(p);
    expect(await session.disconnect({ revokePermissions: true })).toBe('revoked');
    expect(state()).toEqual({ status: 'disconnected' });
    expect(p.requests.at(-1)).toEqual({
      method: 'wallet_revokePermissions',
      params: [{ eth_accounts: {} }],
    });
  });

  it.each([-32601, 4200])('records that revocation is unsupported (%i)', async (code) => {
    const p = new MockProvider({
      handlers: {
        wallet_revokePermissions: () => {
          throw new RpcFailure(code);
        },
      },
    });
    const { session, state } = await connected(p);
    expect(await session.disconnect({ revokePermissions: true })).toBe('unsupported');
    expect(state()).toEqual({ status: 'disconnected' });
  });

  it('a failing revoke still leaves the app disconnected', async () => {
    const p = new MockProvider({
      handlers: {
        wallet_revokePermissions: () => {
          throw new RpcFailure(4001);
        },
      },
    });
    const { session, state } = await connected(p);
    expect(await session.disconnect({ revokePermissions: true })).toBe('failed');
    expect(state()).toEqual({ status: 'disconnected' });
  });

  it('switchWallet disconnects and returns the picker list', async () => {
    const s = setup();
    const a = new MockProvider();
    const b = new MockProvider();
    s.win.announcers.push(
      { info: { uuid: 'a', name: 'A', icon: ICON, rdns: 'a' }, provider: a },
      { info: { uuid: 'b', name: 'B', icon: ICON, rdns: 'b' }, provider: b },
    );
    await s.session.connect(wallet(a, 'a'));
    const list = await s.session.switchWallet();
    expect(s.state()).toEqual({ status: 'disconnected' });
    expect(a.listenerCount()).toBe(0);
    expect(list.map((w) => w.id)).toEqual(['a', 'b']);
    const second = list[1];
    if (!second) throw new Error('expected a second wallet');
    await s.session.connect(second);
    expect(s.state()).toMatchObject({ status: 'connected', wallet: { id: 'b' } });
  });
});

describe('reset (logout, expiry, user switch)', () => {
  it('drops everything synchronously and never calls the wallet', async () => {
    const { provider, session, state } = await connected();
    const before = provider.requests.length;
    session.reset();
    expect(state()).toEqual({ status: 'disconnected' });
    expect(provider.listenerCount()).toBe(0);
    expect(provider.requests.length).toBe(before);
  });

  it('a connect that finishes after a reset does not revive the connection', async () => {
    const s = setup();
    let release: (v: string[]) => void = () => undefined;
    const slow = new MockProvider({
      handlers: {
        eth_requestAccounts: () =>
          new Promise<string[]>((r) => {
            release = r;
          }),
      },
    });
    const pending = s.session.connect(wallet(slow));
    s.session.reset();
    release([ACCOUNT]);
    expect(await pending).toMatchObject({ ok: false, error: { code: 'cancelled' } });
    expect(s.state()).toEqual({ status: 'disconnected' });
    expect(slow.listenerCount()).toBe(0);
  });

  it('a chain switch that finishes after a reset is ignored', async () => {
    const p = new MockProvider({ chainId: '0x1' });
    let release: () => void = () => undefined;
    p.handlers.wallet_switchEthereumChain = () =>
      new Promise<null>((r) => {
        release = () => {
          r(null);
        };
      });
    const { session, state } = await connected(p);
    const pending = session.ensureBaseSepolia();
    await vi.waitFor(() => {
      expect(p.methods).toContain('wallet_switchEthereumChain');
    });
    session.reset();
    release();
    expect(await pending).toMatchObject({ ok: false, error: { code: 'cancelled' } });
    expect(state()).toEqual({ status: 'disconnected' });
  });
});
