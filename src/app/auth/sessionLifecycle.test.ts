// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createSessionController, type NetworkSource } from '../../state';
import { FakeAuthService } from '../../testing/auth';
import { createAppSession } from './appSession';

const noop = (): void => undefined;
const network = (online: boolean): NetworkSource => ({
  isOnline: () => online,
  subscribe: () => () => undefined,
});

async function start(prepare: (auth: FakeAuthService) => void) {
  const auth = new FakeAuthService();
  prepare(auth);
  const controller = createSessionController({ auth, network: network(true) });
  await controller.start();
  return controller;
}

describe('stored session whose access token needs a refresh', () => {
  it('an unreachable Auth endpoint keeps authenticated-offline, not expired', async () => {
    const controller = await start((auth) => {
      auth.setStoredSession('u1', { accessTokenExpired: true });
      auth.setNetwork('offline');
    });
    expect(controller.getState()).toEqual({ status: 'authenticated-offline', userId: 'u1' });
    controller.dispose();
  });

  it('a 5xx Auth endpoint keeps authenticated-offline and marks the cloud unavailable', async () => {
    const controller = await start((auth) => {
      auth.setStoredSession('u1', { accessTokenExpired: true });
      auth.setCloud('down');
    });
    expect(controller.getState()).toEqual({
      status: 'authenticated-offline',
      userId: 'u1',
      cloudUnavailable: true,
    });
    controller.dispose();
  });

  it('a definitive refresh rejection gives expired', async () => {
    const controller = await start((auth) => {
      auth.setStoredSession('u1', { accessTokenExpired: true });
      auth.setRefreshToken('invalid');
    });
    expect(controller.getState()).toEqual({ status: 'expired', userId: 'u1' });
    controller.dispose();
  });
});

describe('app session logout and cross-tab propagation', () => {
  it('signs out locally, tells other tabs, and the receiver ends its session without calling auth', async () => {
    const posted: unknown[] = [];
    const listeners: ((event: { data: unknown }) => void)[] = [];
    class StubBroadcastChannel {
      addEventListener(_t: string, l: (event: { data: unknown }) => void) {
        listeners.push(l);
      }
      removeEventListener = noop;
      postMessage(m: unknown) {
        posted.push(m);
      }
      close = noop;
    }
    vi.stubGlobal('BroadcastChannel', StubBroadcastChannel);
    try {
      const authA = new FakeAuthService();
      authA.setStoredSession('u1');
      const authB = new FakeAuthService();
      authB.setStoredSession('u1');
      const a = createAppSession(authA);
      const b = createAppSession(authB);
      await a.controller.start();
      await b.controller.start();

      const result = await a.logout('local');
      expect(result.ok).toBe(true);
      expect(authA.calls.filter((c) => c.method === 'logout')).toEqual([
        { method: 'logout', scope: 'local' },
      ]);
      expect(posted).toEqual([{ type: 'signed_out' }]);
      expect(a.store.getState().status).toBe('unauthenticated');

      // Deliver the message to tab B (listeners 0 is A's own channel, 1 is B's).
      listeners[1]?.({ data: posted[0] });
      expect(b.store.getState().status).toBe('unauthenticated');
      expect(authB.calls.some((c) => c.method === 'logout')).toBe(false);
      expect(posted).toHaveLength(1);

      a.dispose();
      b.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a failed logout changes nothing and broadcasts nothing', async () => {
    const posted: unknown[] = [];
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        addEventListener = noop;
        removeEventListener = noop;
        postMessage(m: unknown) {
          posted.push(m);
        }
        close = noop;
      },
    );
    try {
      const auth = new FakeAuthService();
      auth.setStoredSession('u1');
      const session = createAppSession(auth);
      await session.controller.start();
      auth.failNext('logout', 'network');
      const result = await session.logout('global');
      expect(result.ok).toBe(false);
      expect(session.store.getState().status).toBe('authenticated');
      expect(posted).toEqual([]);
      session.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
