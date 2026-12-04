import { describe, expect, it, vi } from 'vitest';
import { createFakeBrowser } from '../../testing/fakeTabs';
import { openTabChannel, parseTabMessage, tabChannelName, type TabMessage } from './tabChannel';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';

function open(browser: ReturnType<typeof createFakeBrowser>, userId: string) {
  const tab = browser.tab();
  const received: TabMessage[] = [];
  const channel = openTabChannel({
    userId,
    onMessage: (m) => received.push(m),
    openChannel: tab.openChannel,
  });
  return { tab, channel, received };
}

describe('tab channel', () => {
  it('reaches the other tabs of the user, not the sender', async () => {
    const browser = createFakeBrowser();
    const a = open(browser, U1);
    const b = open(browser, U1);
    a.channel.post({ type: 'write' });
    await browser.flush();
    expect(b.received).toEqual([{ type: 'write' }]);
    expect(a.received).toEqual([]);
  });

  it('does not reach a tab of another user', async () => {
    const browser = createFakeBrowser();
    const a = open(browser, U1);
    const other = open(browser, U2);
    a.channel.post({ type: 'write' });
    a.channel.post({ type: 'sync_request', id: 'x-1', manual: true });
    await browser.flush();
    expect(other.received).toEqual([]);
    expect(tabChannelName(U1)).not.toBe(tabChannelName(U2));
  });

  it('carries fixed fields only: no records, tokens or error text', async () => {
    const browser = createFakeBrowser();
    const a = open(browser, U1);
    open(browser, U1);
    a.channel.post({ type: 'synced', status: 'idle', hold: 'retrying' });
    a.channel.post({ type: 'session' });
    await browser.flush();
    expect(browser.messages.map((m) => m.data)).toEqual([
      { v: 1, type: 'synced', status: 'idle', hold: 'retrying' },
      { v: 1, type: 'session' },
    ]);
  });

  it('ignores malformed messages', () => {
    for (const data of [
      null,
      'write',
      42,
      {},
      { type: 'write' },
      { v: 2, type: 'write' },
      { v: 1, type: 'write', extra: 1 },
      { v: 1, type: 'unknown' },
      { v: 1, type: 'synced', status: 'bogus', hold: null },
      { v: 1, type: 'synced', status: 'idle' },
      { v: 1, type: 'sync_request', id: '', manual: true },
      { v: 1, type: 'sync_request', id: 'a b', manual: true },
      { v: 1, type: 'sync_request', id: 'a', manual: 'yes' },
      { v: 1, type: 'sync_result', id: 'a', ok: 1 },
    ]) {
      expect(parseTabMessage(data)).toBeNull();
    }
  });

  it('accepts every known message', () => {
    const all: TabMessage[] = [
      { type: 'write' },
      { type: 'session' },
      { type: 'synced', status: 'cloud_unavailable', hold: 'auth_required' },
      { type: 'synced', status: 'offline', hold: null },
      { type: 'sync_request', id: 'abc-1', manual: false },
      { type: 'sync_ack', id: 'abc-1' },
      { type: 'sync_result', id: 'abc-1', ok: true },
    ];
    for (const m of all) expect(parseTabMessage({ v: 1, ...m })).toEqual(m);
  });

  it('is silent after close', async () => {
    const browser = createFakeBrowser();
    const a = open(browser, U1);
    const b = open(browser, U1);
    b.channel.close();
    a.channel.post({ type: 'write' });
    await browser.flush();
    expect(b.received).toEqual([]);
    b.channel.post({ type: 'write' });
    await browser.flush();
    expect(a.received).toEqual([]);
  });

  it('is a safe no-op without a BroadcastChannel', () => {
    const channel = openTabChannel({ userId: U1, onMessage: vi.fn(), openChannel: () => null });
    expect(() => {
      channel.post({ type: 'write' });
      channel.close();
    }).not.toThrow();
  });
});
