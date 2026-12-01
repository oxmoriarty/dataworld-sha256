import { describe, expect, it, vi } from 'vitest';
import { FakeAuthService } from '../testing/auth';
import { createSessionStore, sessionActions, sessionUserId, type SessionState } from './session';
import {
  createSessionController,
  isAllowedTransition,
  type NetworkSource,
  type SessionController,
} from './sessionController';

class FakeNetwork implements NetworkSource {
  online = true;
  private listeners = new Set<(online: boolean) => void>();
  isOnline = (): boolean => this.online;
  subscribe = (cb: (online: boolean) => void): (() => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };
  set(online: boolean): void {
    this.online = online;
    for (const l of [...this.listeners]) l(online);
  }
  get count(): number {
    return this.listeners.size;
  }
}

function setup() {
  const auth = new FakeAuthService();
  const network = new FakeNetwork();
  const controller = createSessionController({ auth, network });
  const seen: SessionState['status'][] = [];
  controller.subscribe(() => {
    seen.push(controller.getState().status);
  });
  return { auth, network, controller, seen };
}

async function started(
  prepare: (ctx: ReturnType<typeof setup>) => void,
): Promise<ReturnType<typeof setup>> {
  const ctx = setup();
  prepare(ctx);
  await ctx.controller.start();
  return ctx;
}

const status = (c: SessionController): string => c.getState().status;
const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('transition table', () => {
  it('never re-enters initializing', () => {
    for (const from of [
      'unauthenticated',
      'authenticated',
      'authenticated-offline',
      'expired',
      'recovery',
    ] as const) {
      expect(isAllowedTransition(from, 'initializing')).toBe(false);
    }
  });

  it('does not let offline or expiry arise from unauthenticated, or offline from expired', () => {
    expect(isAllowedTransition('unauthenticated', 'authenticated-offline')).toBe(false);
    expect(isAllowedTransition('unauthenticated', 'expired')).toBe(false);
    expect(isAllowedTransition('expired', 'authenticated-offline')).toBe(false);
    expect(isAllowedTransition('recovery', 'expired')).toBe(false);
  });
});

describe('initialization', () => {
  it('starts in initializing and exposes no user id', () => {
    const { controller } = setup();
    expect(controller.getState()).toEqual({ status: 'initializing' });
    expect(sessionUserId(controller.getState())).toBeNull();
  });

  it('initializing -> unauthenticated when no session is stored', async () => {
    const { controller } = await started(() => undefined);
    expect(controller.getState()).toEqual({ status: 'unauthenticated' });
  });

  it('initializing -> authenticated with a stored valid session', async () => {
    const { controller } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    expect(controller.getState()).toEqual({ status: 'authenticated', userId: 'u1' });
  });

  it('initializing -> authenticated-offline when the device is offline', async () => {
    const { controller } = await started(({ auth, network }) => {
      auth.setStoredSession('u1', { accessTokenExpired: true });
      auth.setNetwork('offline');
      network.online = false;
    });
    expect(controller.getState()).toEqual({ status: 'authenticated-offline', userId: 'u1' });
  });

  it('initializing -> authenticated-offline with a cloud flag on a server error', async () => {
    const { controller } = await started(({ auth }) => {
      auth.setStoredSession('u1', { accessTokenExpired: true });
      auth.setCloud('down');
    });
    expect(controller.getState()).toEqual({
      status: 'authenticated-offline',
      userId: 'u1',
      cloudUnavailable: true,
    });
  });

  it('initializing -> expired on a definitive refresh rejection', async () => {
    const { controller } = await started(({ auth }) => {
      auth.setStoredSession('u1', { accessTokenExpired: true });
      auth.setRefreshToken('invalid');
    });
    expect(controller.getState()).toEqual({ status: 'expired', userId: 'u1' });
    expect(sessionUserId(controller.getState())).toBeNull();
  });

  it('a rejection with an unknown owner becomes unauthenticated', async () => {
    const { controller } = await started(({ auth }) => {
      auth.overrideRead({ kind: 'rejected', userId: null });
    });
    expect(status(controller)).toBe('unauthenticated');
  });

  it('start is idempotent', async () => {
    const { controller, auth } = await started(() => undefined);
    await controller.start();
    expect(auth.calls.filter((c) => c.method === 'currentSession')).toHaveLength(1);
    expect(auth.listenerCount).toBe(1);
  });
});

describe('network changes', () => {
  it('authenticated -> authenticated-offline on offline and back on online', async () => {
    const { controller, auth, network } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    network.set(false);
    expect(controller.getState()).toEqual({ status: 'authenticated-offline', userId: 'u1' });
    auth.setStoredSession('u1');
    network.set(true);
    await flush();
    expect(controller.getState()).toEqual({ status: 'authenticated', userId: 'u1' });
  });

  it('a failed revalidation after online keeps offline and is not expiry', async () => {
    const { controller, auth, network } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    network.set(false);
    auth.setStoredSession('u1', { accessTokenExpired: true });
    auth.setNetwork('offline');
    network.set(true);
    await flush();
    expect(controller.getState()).toEqual({ status: 'authenticated-offline', userId: 'u1' });
  });

  it('Auth 5xx after online keeps offline with the cloud flag', async () => {
    const { controller, auth, network } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    network.set(false);
    auth.setStoredSession('u1', { accessTokenExpired: true });
    auth.setCloud('down');
    network.set(true);
    await flush();
    expect(controller.getState()).toMatchObject({
      status: 'authenticated-offline',
      cloudUnavailable: true,
    });
  });

  it('authenticated-offline -> expired on a rejection after online', async () => {
    const { controller, auth, network } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    network.set(false);
    auth.setStoredSession('u1', { accessTokenExpired: true });
    auth.setRefreshToken('invalid');
    network.set(true);
    await flush();
    expect(controller.getState()).toEqual({ status: 'expired', userId: 'u1' });
  });

  it('authenticated -> expired on a rejection found by revalidate', async () => {
    const { controller, auth } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    auth.setStoredSession('u1', { accessTokenExpired: true });
    auth.setRefreshToken('invalid');
    await controller.revalidate();
    expect(controller.getState()).toEqual({ status: 'expired', userId: 'u1' });
  });

  it('authenticated -> authenticated-offline when revalidate cannot reach the network', async () => {
    const { controller, auth } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    auth.setStoredSession('u1', { accessTokenExpired: true });
    auth.setNetwork('offline');
    await controller.revalidate();
    expect(controller.getState()).toEqual({ status: 'authenticated-offline', userId: 'u1' });
  });

  it('network events do not change unauthenticated, expired or recovery', async () => {
    const a = await started(() => undefined);
    a.network.set(false);
    a.network.set(true);
    expect(status(a.controller)).toBe('unauthenticated');

    const b = await started(({ auth }) => {
      auth.setStoredSession('u1', { accessTokenExpired: true });
      auth.setRefreshToken('invalid');
    });
    b.network.set(false);
    b.network.set(true);
    await flush();
    expect(status(b.controller)).toBe('expired');

    const c = await started(() => undefined);
    c.auth.simulateRecoveryLink('u1');
    c.network.set(false);
    c.network.set(true);
    await flush();
    expect(status(c.controller)).toBe('recovery');
  });

  it('revalidate leaves expired and unauthenticated alone', async () => {
    const { controller, auth } = await started(({ auth }) => {
      auth.setStoredSession('u1', { accessTokenExpired: true });
      auth.setRefreshToken('invalid');
    });
    auth.setStoredSession('u2');
    await controller.revalidate();
    expect(controller.getState()).toEqual({ status: 'expired', userId: 'u1' });
  });
});

describe('auth events', () => {
  it('unauthenticated -> authenticated on signed_in', async () => {
    const { controller, auth } = await started(() => undefined);
    auth.emit({ type: 'signed_in', userId: 'u1' });
    expect(controller.getState()).toEqual({ status: 'authenticated', userId: 'u1' });
  });

  it('login through the controller path publishes the user id', async () => {
    const { controller, auth } = await started(() => undefined);
    await auth.login();
    expect(sessionUserId(controller.getState())).toBe('user-1');
  });

  it('signed_in while the device is offline keeps authenticated-offline', async () => {
    const { controller, auth, network } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    network.set(false);
    auth.emit({ type: 'signed_in', userId: 'u1' });
    expect(controller.getState()).toEqual({ status: 'authenticated-offline', userId: 'u1' });
  });

  it('token_refreshed moves offline to authenticated', async () => {
    const { controller, auth, network } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    network.set(false);
    auth.emit({ type: 'token_refreshed', userId: 'u1' });
    expect(controller.getState()).toEqual({ status: 'authenticated', userId: 'u1' });
  });

  it('an unrequested signed_out while authenticated or offline gives expired', async () => {
    const a = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    a.auth.emit({ type: 'signed_out' });
    expect(a.controller.getState()).toEqual({ status: 'expired', userId: 'u1' });

    const b = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    b.network.set(false);
    b.auth.emit({ type: 'signed_out' });
    expect(b.controller.getState()).toEqual({ status: 'expired', userId: 'u1' });
  });

  it('initial_session and user_updated do not change the state', async () => {
    const { controller, auth } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    auth.emit({ type: 'initial_session', userId: null });
    auth.emit({ type: 'user_updated', userId: 'u1' });
    expect(controller.getState()).toEqual({ status: 'authenticated', userId: 'u1' });
  });

  it('expired -> authenticated on a new sign-in', async () => {
    const { controller, auth } = await started(({ auth }) => {
      auth.setStoredSession('u1', { accessTokenExpired: true });
      auth.setRefreshToken('invalid');
    });
    auth.emit({ type: 'signed_in', userId: 'u1' });
    expect(controller.getState()).toEqual({ status: 'authenticated', userId: 'u1' });
  });

  it('repeated and interleaved events never produce a contradictory state', async () => {
    const { controller, auth, seen } = await started(() => undefined);
    seen.length = 0;
    auth.emit({ type: 'signed_in', userId: 'u1' });
    auth.emit({ type: 'signed_in', userId: 'u1' });
    auth.emit({ type: 'token_refreshed', userId: 'u1' });
    auth.emit({ type: 'signed_out' });
    auth.emit({ type: 'signed_out' });
    auth.emit({ type: 'token_refreshed', userId: 'u1' });
    expect(controller.getState()).toEqual({ status: 'expired', userId: 'u1' });
    // Duplicate events do not notify again.
    expect(seen).toEqual(['authenticated', 'expired']);
    expect(isAllowedTransition('expired', 'authenticated-offline')).toBe(false);
  });

  it('a stale read does not override an event that arrived while it was in flight', async () => {
    const { controller, auth } = setup();
    auth.setStoredSession('u1');
    const pending = controller.start();
    auth.emit({ type: 'signed_in', userId: 'u2' });
    await pending;
    expect(controller.getState()).toEqual({ status: 'authenticated', userId: 'u2' });
  });

  it('signed_out while initializing is ignored so the read decides', async () => {
    const { controller, auth } = setup();
    auth.setStoredSession('u1', { accessTokenExpired: true });
    auth.setRefreshToken('invalid');
    const pending = controller.start();
    auth.emit({ type: 'signed_out' });
    await pending;
    expect(controller.getState()).toEqual({ status: 'expired', userId: 'u1' });
  });
});

describe('recovery', () => {
  it.each(['unauthenticated', 'authenticated', 'authenticated-offline', 'expired'] as const)(
    '%s -> recovery on the recovery event, with no workspace user id',
    async (from) => {
      const { controller, auth, network } = await started(({ auth }) => {
        if (from !== 'unauthenticated') auth.setStoredSession('u1');
        if (from === 'expired') {
          auth.setStoredSession('u1', { accessTokenExpired: true });
          auth.setRefreshToken('invalid');
        }
      });
      if (from === 'authenticated-offline') network.set(false);
      expect(status(controller)).toBe(from);
      auth.simulateRecoveryLink('u1');
      expect(controller.getState()).toEqual({ status: 'recovery' });
      expect(sessionUserId(controller.getState())).toBeNull();
    },
  );

  it('initializing -> recovery when the event arrives during the first read', async () => {
    const { controller, auth } = setup();
    auth.setStoredSession('u1');
    const pending = controller.start();
    auth.simulateRecoveryLink('u1');
    await pending;
    expect(controller.getState()).toEqual({ status: 'recovery' });
  });

  it('sign-in and refresh events do not leave recovery', async () => {
    const { controller, auth } = await started(() => undefined);
    auth.simulateRecoveryLink('u1');
    auth.emit({ type: 'signed_in', userId: 'u1' });
    auth.emit({ type: 'token_refreshed', userId: 'u1' });
    auth.emit({ type: 'user_updated', userId: 'u1' });
    expect(controller.getState()).toEqual({ status: 'recovery' });
    await controller.revalidate();
    expect(status(controller)).toBe('recovery');
  });

  it('completing the reset gives authenticated when a valid session exists', async () => {
    const { controller, auth } = await started(() => undefined);
    auth.simulateRecoveryLink('u1');
    const result = await controller.completePasswordReset('a-new-password');
    expect(result.ok).toBe(true);
    expect(controller.getState()).toEqual({ status: 'authenticated', userId: 'u1' });
  });

  it('completing the reset while offline gives authenticated-offline', async () => {
    const { controller, auth, network } = await started(() => undefined);
    auth.simulateRecoveryLink('u1');
    network.online = false;
    await controller.completePasswordReset('a-new-password');
    expect(status(controller)).toBe('authenticated-offline');
  });

  it('a failed reset stays in recovery and returns a safe failure', async () => {
    const { controller, auth } = await started(() => undefined);
    auth.simulateRecoveryLink('u1');
    auth.failNext('completePasswordReset', 'weak_password');
    const result = await controller.completePasswordReset('short');
    expect(result).toMatchObject({ ok: false, error: { kind: 'weak_password' } });
    expect(status(controller)).toBe('recovery');
  });

  it('refuses to reset outside recovery without calling the service', async () => {
    const { controller, auth } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    const result = await controller.completePasswordReset('a-new-password');
    expect(result).toMatchObject({ ok: false, error: { kind: 'session_required' } });
    expect(auth.calls.some((c) => c.method === 'completePasswordReset')).toBe(false);
  });

  it('signed_out leaves recovery for unauthenticated', async () => {
    const { controller, auth } = await started(() => undefined);
    auth.simulateRecoveryLink('u1');
    auth.emit({ type: 'signed_out' });
    expect(status(controller)).toBe('unauthenticated');
  });
});

describe('logout', () => {
  it.each(['local', 'global'] as const)(
    'authenticated -> unauthenticated with scope %s',
    async (scope) => {
      const { controller, auth } = await started(({ auth }) => {
        auth.setStoredSession('u1');
      });
      const result = await controller.logout(scope);
      expect(result.ok).toBe(true);
      expect(controller.getState()).toEqual({ status: 'unauthenticated' });
      expect(auth.calls.filter((c) => c.method === 'logout')).toEqual([
        { method: 'logout', scope },
      ]);
    },
  );

  it('logout is not mistaken for expiry', async () => {
    const { seen, controller } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    seen.length = 0;
    await controller.logout('local');
    expect(seen).toEqual(['unauthenticated']);
  });

  it('expired -> unauthenticated on logout', async () => {
    const { controller } = await started(({ auth }) => {
      auth.setStoredSession('u1', { accessTokenExpired: true });
      auth.setRefreshToken('invalid');
    });
    await controller.logout('local');
    expect(status(controller)).toBe('unauthenticated');
  });

  it('a failed logout keeps the state and returns a failure', async () => {
    const { controller, auth } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    auth.failNext('logout', 'network');
    const result = await controller.logout('global');
    expect(result).toMatchObject({ ok: false, error: { kind: 'network' } });
    expect(controller.getState()).toEqual({ status: 'authenticated', userId: 'u1' });
    // A later unrelated sign-out is again treated as unrequested.
    auth.emit({ type: 'signed_out' });
    expect(status(controller)).toBe('expired');
  });
});

describe('subscriptions and disposal', () => {
  it('dispose removes the auth and network subscriptions and stops notifications', async () => {
    const { controller, auth, network, seen } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    expect(auth.listenerCount).toBe(1);
    expect(network.count).toBe(1);
    controller.dispose();
    expect(auth.listenerCount).toBe(0);
    expect(network.count).toBe(0);
    const before = seen.length;
    auth.emit({ type: 'signed_out' });
    network.set(false);
    await controller.revalidate();
    expect(seen).toHaveLength(before);
    controller.dispose();
  });

  it('a read finishing after dispose is dropped', async () => {
    const { controller, auth } = setup();
    auth.setStoredSession('u1');
    const pending = controller.start();
    controller.dispose();
    await pending;
    expect(controller.getState()).toEqual({ status: 'initializing' });
  });

  it('start after dispose does nothing', async () => {
    const { controller, auth } = setup();
    controller.dispose();
    await controller.start();
    expect(auth.listenerCount).toBe(0);
  });

  it('works on a caller-provided store and leaves it alive on dispose', async () => {
    const auth = new FakeAuthService();
    auth.setStoredSession('u1');
    const store = createSessionStore(sessionActions.initializing());
    const controller = createSessionController({ auth, network: new FakeNetwork(), store });
    await controller.start();
    expect(store.getState()).toEqual({ status: 'authenticated', userId: 'u1' });
    controller.dispose();
    expect(store.isDestroyed()).toBe(false);
  });

  it('notifies subscribers once per real change', async () => {
    const { controller, auth } = setup();
    const listener = vi.fn();
    const off = controller.subscribe(listener);
    auth.setStoredSession('u1');
    await controller.start();
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    auth.emit({ type: 'signed_out' });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('privacy', () => {
  it('states and failures carry only ids and fixed text, and nothing is logged', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const { controller, auth } = await started(({ auth }) => {
      auth.setStoredSession('u1');
    });
    auth.failNext('logout', 'cloud_unavailable');
    const failed = await controller.logout('global');
    auth.emit({ type: 'signed_out' });
    const dump = JSON.stringify([controller.getState(), failed]);
    expect(dump).not.toMatch(/token|password|secret|eyJ/i);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});
