import { describe, expect, it, vi } from 'vitest';
import { createCrossTabSync, type ChannelLike } from './crossTab';

type Listener = (event: { data: unknown }) => void;

/** In-memory BroadcastChannel: a post reaches every other channel of the same name, never itself. */
class Bus {
  readonly channels = new Set<StubChannel>();
  open(): StubChannel {
    return new StubChannel(this);
  }
}
class StubChannel implements ChannelLike {
  listeners = new Set<Listener>();
  posted: unknown[] = [];
  closed = false;
  constructor(private readonly bus: Bus) {
    bus.channels.add(this);
  }
  postMessage(message: unknown): void {
    this.posted.push(message);
    for (const other of this.bus.channels) {
      if (other === this || other.closed) continue;
      for (const l of [...other.listeners]) l({ data: structuredClone(message) });
    }
  }
  close(): void {
    this.closed = true;
    this.bus.channels.delete(this);
  }
  addEventListener(_t: 'message', l: Listener): void {
    this.listeners.add(l);
  }
  removeEventListener(_t: 'message', l: Listener): void {
    this.listeners.delete(l);
  }
}

describe('cross-tab sign-out', () => {
  it('reaches the other tab, not the sender', () => {
    const bus = new Bus();
    const a = vi.fn();
    const b = vi.fn();
    const tabA = createCrossTabSync({ onSignedOut: a, openChannel: () => bus.open() });
    createCrossTabSync({ onSignedOut: b, openChannel: () => bus.open() });
    tabA.announceSignedOut();
    expect(b).toHaveBeenCalledTimes(1);
    expect(a).not.toHaveBeenCalled();
  });

  it('carries only a type: no token, password, email or user id', () => {
    const bus = new Bus();
    const channel = bus.open();
    const tab = createCrossTabSync({ onSignedOut: vi.fn(), openChannel: () => channel });
    tab.announceSignedOut();
    expect(channel.posted).toEqual([{ type: 'signed_out' }]);
    expect(JSON.stringify(channel.posted)).not.toMatch(/token|password|@|user/i);
  });

  it('does not rebroadcast what it receives, so two tabs never loop', () => {
    const bus = new Bus();
    const channelB = bus.open();
    createCrossTabSync({ onSignedOut: vi.fn(), openChannel: () => channelB });
    const tabA = createCrossTabSync({ onSignedOut: vi.fn(), openChannel: () => bus.open() });
    tabA.announceSignedOut();
    expect(channelB.posted).toEqual([]);
  });

  it('ignores malformed messages', () => {
    const bus = new Bus();
    const onSignedOut = vi.fn();
    createCrossTabSync({ onSignedOut, openChannel: () => bus.open() });
    const sender = bus.open();
    for (const data of [
      null,
      'signed_out',
      { type: 'other' },
      { type: 'signed_out', userId: 'u' },
    ]) {
      sender.postMessage(data);
    }
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it('removes the listener, closes the channel and stays quiet after dispose', () => {
    const bus = new Bus();
    const channel = bus.open();
    const onSignedOut = vi.fn();
    const tab = createCrossTabSync({ onSignedOut, openChannel: () => channel });
    tab.dispose();
    tab.dispose();
    expect(channel.closed).toBe(true);
    expect(channel.listeners.size).toBe(0);
    tab.announceSignedOut();
    expect(channel.posted).toEqual([]);
  });

  it('is a safe no-op when BroadcastChannel is unavailable', () => {
    const tab = createCrossTabSync({ onSignedOut: vi.fn(), openChannel: () => null });
    expect(() => {
      tab.announceSignedOut();
      tab.dispose();
    }).not.toThrow();
  });

  it('is a safe no-op when the global BroadcastChannel is missing', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const tab = createCrossTabSync({ onSignedOut: vi.fn() });
    expect(() => {
      tab.announceSignedOut();
      tab.dispose();
    }).not.toThrow();
    vi.unstubAllGlobals();
  });
});
