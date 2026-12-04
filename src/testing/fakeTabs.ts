/**
 * In-memory stand-ins for the browser APIs that tie tabs together, for jsdom and Node, where
 * `navigator.locks` is missing and `BroadcastChannel` does not connect separate "tabs".
 * TEST SUPPORT ONLY.
 *
 * `createFakeBrowser()` is one browser: its tabs share one lock table and one set of channel
 * names. `browser.tab()` gives a tab its own `locks` and `openChannel`, and `tab.kill()` ends the
 * tab the way a crash or a closed page does: its lock is released without any callback of its own
 * running, its waiting requests vanish and its channels stop.
 */
import type { LockManagerLike } from '../services/sync/leader';
import type { TabChannelLike } from '../services/sync/tabChannel';

type Listener = (event: { data: unknown }) => void;

interface LockRequest {
  readonly tab: FakeTab;
  readonly name: string;
  readonly callback: () => Promise<unknown>;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
  readonly signal: AbortSignal | undefined;
  onAbort: (() => void) | null;
}

export interface FakeTab {
  readonly id: number;
  readonly locks: LockManagerLike;
  readonly openChannel: (name: string) => TabChannelLike;
  /** The tab dies: the browser frees what it held and drops what it waited for. */
  kill: () => void;
  readonly dead: boolean;
  /**
   * The tab is frozen (a throttled or discarded page that still holds its lock): it keeps the lock
   * but neither sends nor receives messages.
   */
  freeze: () => void;
  readonly frozen: boolean;
}

export interface FakeBrowser {
  tab: () => FakeTab;
  /** Which tab holds the lock, or null. */
  holder: (lockName: string) => number | null;
  /** How many tabs wait for the lock. */
  waiting: (lockName: string) => number;
  /** Messages are delivered after this many microtask turns; `flush` waits for them. */
  flush: () => Promise<void>;
  /** All messages posted so far, in order, as the receivers saw them. */
  readonly messages: readonly { readonly channel: string; readonly data: unknown }[];
}

class AbortError extends Error {
  override name = 'AbortError';
}

export function createFakeBrowser(): FakeBrowser {
  const held = new Map<string, LockRequest>();
  const queues = new Map<string, LockRequest[]>();
  const channels = new Map<string, Set<FakeChannel>>();
  const messages: { channel: string; data: unknown }[] = [];
  let nextTab = 1;
  let pendingDeliveries = 0;

  function grant(name: string): void {
    if (held.has(name)) return;
    const next = queues.get(name)?.shift();
    if (!next) return;
    held.set(name, next);
    if (next.signal && next.onAbort) next.signal.removeEventListener('abort', next.onAbort);
    // The callback runs in a later turn, as in a browser.
    queueMicrotask(() => {
      if (held.get(name) !== next || next.tab.dead) return;
      let result: Promise<unknown>;
      try {
        result = Promise.resolve(next.callback());
      } catch (error) {
        result = Promise.reject(error instanceof Error ? error : new Error('callback failed'));
      }
      result.then(
        (value) => {
          if (held.get(name) === next) {
            held.delete(name);
            next.resolve(value);
            grant(name);
          }
        },
        (reason: unknown) => {
          if (held.get(name) === next) {
            held.delete(name);
            next.reject(reason);
            grant(name);
          }
        },
      );
    });
  }

  class FakeChannel implements TabChannelLike {
    private readonly listeners = new Set<Listener>();
    closed = false;
    constructor(
      readonly name: string,
      private readonly tab: FakeTab,
    ) {
      let set = channels.get(name);
      if (!set) channels.set(name, (set = new Set()));
      set.add(this);
    }
    postMessage(message: unknown): void {
      if (this.closed || this.tab.dead || this.tab.frozen) return;
      const data = structuredClone(message);
      messages.push({ channel: this.name, data });
      for (const other of channels.get(this.name) ?? []) {
        if (other === this || other.closed || other.tab.dead || other.tab.frozen) continue;
        pendingDeliveries += 1;
        queueMicrotask(() => {
          pendingDeliveries -= 1;
          if (other.closed || other.tab.dead || other.tab.frozen) return;
          for (const listener of [...other.listeners]) listener({ data: structuredClone(data) });
        });
      }
    }
    close(): void {
      this.closed = true;
      channels.get(this.name)?.delete(this);
    }
    addEventListener(_type: 'message', listener: Listener): void {
      this.listeners.add(listener);
    }
    removeEventListener(_type: 'message', listener: Listener): void {
      this.listeners.delete(listener);
    }
  }

  function tab(): FakeTab {
    const mine: FakeChannel[] = [];
    const state = { dead: false, frozen: false };
    const self: FakeTab = {
      id: nextTab++,
      get dead() {
        return state.dead;
      },
      get frozen() {
        return state.frozen;
      },
      freeze() {
        state.frozen = true;
      },
      locks: {
        request(name, options, callback) {
          return new Promise((resolve, reject) => {
            if (state.dead) return;
            const request: LockRequest = {
              tab: self,
              name,
              callback,
              resolve,
              reject,
              signal: options.signal,
              onAbort: null,
            };
            if (options.signal?.aborted) {
              reject(new AbortError('aborted'));
              return;
            }
            if (options.signal) {
              request.onAbort = () => {
                const queue = queues.get(name) ?? [];
                const at = queue.indexOf(request);
                if (at >= 0) {
                  queue.splice(at, 1);
                  reject(new AbortError('aborted'));
                }
              };
              options.signal.addEventListener('abort', request.onAbort);
            }
            const queue = queues.get(name) ?? [];
            queue.push(request);
            queues.set(name, queue);
            grant(name);
          });
        },
      },
      openChannel(name) {
        const channel = new FakeChannel(name, self);
        mine.push(channel);
        return channel;
      },
      kill() {
        if (state.dead) return;
        state.dead = true;
        for (const channel of mine) channel.close();
        for (const [name, queue] of queues) {
          queues.set(
            name,
            queue.filter((r) => r.tab !== self),
          );
        }
        for (const [name, request] of [...held]) {
          if (request.tab === self) {
            held.delete(name);
            grant(name);
          }
        }
      },
    };
    return self;
  }

  return {
    tab,
    holder: (name) => held.get(name)?.tab.id ?? null,
    waiting: (name) => queues.get(name)?.length ?? 0,
    async flush() {
      for (let i = 0; i < 50 && pendingDeliveries > 0; i += 1) await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    },
    messages,
  };
}
