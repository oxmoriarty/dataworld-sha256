import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockProvider, MockWindow, ICON } from '../../testing/wallet/mockProvider';
import { DISCOVERY_WINDOW_MS, MAX_WALLETS, discoverWallets } from './walletDiscovery';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const info = (n: number, extra: Record<string, unknown> = {}) => ({
  uuid: `uuid-${String(n)}`,
  name: `Wallet ${String(n)}`,
  icon: ICON,
  rdns: `io.wallet${String(n)}`,
  ...extra,
});

async function run(win: MockWindow) {
  const promise = discoverWallets(win);
  await vi.advanceTimersByTimeAsync(DISCOVERY_WINDOW_MS);
  return promise;
}

describe('wallet discovery', () => {
  it('does nothing until it is called (no listener, no event)', () => {
    const win = new MockWindow();
    expect(win.addCalls).toBe(0);
    expect(win.dispatched).toEqual([]);
  });

  it('registers the listener, requests providers, and removes the listener afterwards', async () => {
    const win = new MockWindow();
    const list = await run(win);
    expect(list).toEqual([]);
    expect(win.dispatched).toEqual(['eip6963:requestProvider']);
    expect(win.listeners.get('eip6963:announceProvider')?.size).toBe(0);
  });

  it('no wallet at all gives an empty list', async () => {
    expect(await run(new MockWindow())).toEqual([]);
  });

  it('collects several EIP-6963 wallets with name and icon', async () => {
    const win = new MockWindow();
    win.announcers.push(
      { info: info(1), provider: new MockProvider() },
      { info: info(2), provider: new MockProvider() },
    );
    const list = await run(win);
    expect(list.map((w) => [w.id, w.name, w.icon, w.source])).toEqual([
      ['uuid-1', 'Wallet 1', ICON, 'eip6963'],
      ['uuid-2', 'Wallet 2', ICON, 'eip6963'],
    ]);
  });

  it('does not offer window.ethereum when EIP-6963 wallets announced', async () => {
    const win = new MockWindow();
    win.ethereum = new MockProvider();
    win.announcers.push({ info: info(1), provider: new MockProvider() });
    expect((await run(win)).map((w) => w.source)).toEqual(['eip6963']);
  });

  it('falls back to window.ethereum after the window when nothing announced', async () => {
    const win = new MockWindow();
    const provider = new MockProvider();
    win.ethereum = provider;
    const promise = discoverWallets(win);
    await vi.advanceTimersByTimeAsync(DISCOVERY_WINDOW_MS - 1);
    let settled = false;
    void promise.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const list = await promise;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'window.ethereum', source: 'window.ethereum' });
    expect(list[0]?.provider).toBe(provider);
  });

  it('ignores an unusable window.ethereum', async () => {
    const win = new MockWindow();
    win.ethereum = { isMetaMask: true };
    expect(await run(win)).toEqual([]);
  });

  it('a late announcement is accepted inside the window', async () => {
    const win = new MockWindow();
    const promise = discoverWallets(win);
    await vi.advanceTimersByTimeAsync(100);
    win.announce(info(1), new MockProvider());
    await vi.advanceTimersByTimeAsync(DISCOVERY_WINDOW_MS);
    expect((await promise).map((w) => w.id)).toEqual(['uuid-1']);
  });

  it('drops malformed announcements, duplicates, hostile icons and long names', async () => {
    const win = new MockWindow();
    const good = new MockProvider();
    win.announcers.push(
      { info: info(1), provider: good },
      { info: info(1, { name: 'Impostor' }), provider: new MockProvider() }, // duplicate uuid
      { info: info(2), provider: {} }, // no request()
      { info: { name: 'No id', icon: ICON }, provider: new MockProvider() },
      { info: info(3, { icon: 'https://evil.example/x.png' }), provider: new MockProvider() },
      { info: info(4, { name: `  A\u202EB\n${'x'.repeat(200)}` }), provider: new MockProvider() },
    );
    const list = await run(win);
    expect(list.map((w) => w.id)).toEqual(['uuid-1', 'uuid-3', 'uuid-4']);
    expect(list[0]?.name).toBe('Wallet 1');
    expect(list[1]?.icon).toBeNull();
    const name = list[2]?.name ?? '';
    expect(name).not.toMatch(/[\u202e\n]/);
    expect(name.length).toBeLessThanOrEqual(64);
  });

  it('caps the number of wallets', async () => {
    const win = new MockWindow();
    for (let i = 0; i < MAX_WALLETS + 5; i += 1) {
      win.announcers.push({ info: info(i), provider: new MockProvider() });
    }
    expect(await run(win)).toHaveLength(MAX_WALLETS);
  });

  it('asks the providers for nothing', async () => {
    const win = new MockWindow();
    const p = new MockProvider();
    win.announcers.push({ info: info(1), provider: p });
    win.ethereum = p;
    await run(win);
    expect(p.requests).toEqual([]);
  });
});
