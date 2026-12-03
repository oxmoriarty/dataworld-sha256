import { sessionUserId, type SessionController } from '../../state';
import type { SessionState, Store } from '../../state';
import type { UserDatabase } from '../../adapters/local/openUserDatabase';
import {
  createGuardedIndexedDb,
  type GuardedIndexedDb,
} from '../../adapters/storage/guardedIndexedDb';
import { FakeAuthService } from '../auth';

export const E2E_HOOK_NAME = '__DW_E2E_AUTH__';
export const E2E_INIT_NAME = '__DW_E2E_INIT__';

export type E2eInitialState =
  | 'initializing'
  | 'unauthenticated'
  | 'authenticated'
  | 'authenticated-offline'
  | 'expired'
  | 'recovery';

/** Set by Playwright with `addInitScript` before the page scripts run. */
export interface E2eInit {
  state?: E2eInitialState;
  userId?: string;
}

export interface E2eAuthHook {
  /** Lets the first session read finish when the page started in `initializing`. */
  release: () => void;
  /** Fires the sign-in event, as a successful login would. */
  login: (userId?: string) => Promise<void>;
  /** Signs out with the explicit local scope. */
  logout: () => Promise<void>;
  /** The stored session ends and the refresh token is rejected. */
  expire: () => Promise<void>;
  /** The user opened a password recovery link. */
  recovery: () => void;
  status: () => string;
  /** Tries to open a database through the guarded opener. */
  openDb: (name: string) => Promise<'opened' | 'refused'>;
  /** Creates the signed-in user's local database with one world and `outbox` pending operations. */
  seedLocalData: (outbox?: number) => Promise<void>;
  attach: (
    controller: SessionController,
    store: Store<SessionState>,
    logout?: (scope: 'local') => Promise<unknown>,
    local?: { open: (userId: string) => Promise<UserDatabase> },
  ) => void;
}

type E2eWindow = Record<string, unknown>;

/**
 * Builds a FakeAuthService in the state asked for by `window.__DW_E2E_INIT__` and publishes the
 * control hook on `window.__DW_E2E_AUTH__`.
 */
export function installE2eAuth(target: Window): { auth: FakeAuthService; hook: E2eAuthHook } {
  const init = ((target as unknown as E2eWindow)[E2E_INIT_NAME] ?? {}) as E2eInit;
  const state = init.state ?? 'unauthenticated';
  const userId = init.userId ?? 'e2e-user';
  const auth = new FakeAuthService();
  auth.nextUserId = userId;

  if (state === 'authenticated' || state === 'initializing') auth.setStoredSession(userId);
  if (state === 'authenticated-offline') {
    auth.setStoredSession(userId, { accessTokenExpired: true });
    auth.setNetwork('offline');
  }
  if (state === 'expired') {
    auth.setStoredSession(userId, { accessTokenExpired: true });
    auth.setRefreshToken('invalid');
  }

  // The first read waits for `release()` while the page starts in `initializing`.
  let release = (): void => undefined;
  if (state === 'initializing') {
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = auth.currentSession.bind(auth);
    auth.currentSession = async () => {
      await gate;
      return read();
    };
  }

  let controller: SessionController | null = null;
  let store: Store<SessionState> | null = null;
  let idb: GuardedIndexedDb | null = null;
  let logoutAction: ((scope: 'local') => Promise<unknown>) | null = null;
  let local: { open: (userId: string) => Promise<UserDatabase> } | null = null;
  const need = (): SessionController => {
    if (!controller) throw new Error('e2e hook is not attached');
    return controller;
  };

  const hook: E2eAuthHook = {
    release,
    async login(id = userId) {
      auth.nextUserId = id;
      await auth.login();
    },
    async logout() {
      await (logoutAction ?? need().logout.bind(need()))('local');
    },
    async expire() {
      auth.setStoredSession(userId, { accessTokenExpired: true });
      auth.setRefreshToken('invalid');
      await need().revalidate();
    },
    recovery() {
      auth.simulateRecoveryLink();
    },
    status: () => store?.getState().status ?? 'detached',
    async openDb(name) {
      if (!idb) throw new Error('e2e hook is not attached');
      try {
        (await idb.open(name)).close();
        return 'opened';
      } catch {
        return 'refused';
      }
    },
    async seedLocalData(outbox = 0) {
      const id = store ? sessionUserId(store.getState()) : null;
      if (!local || id === null) throw new Error('no local data or no session');
      const db = await local.open(id);
      if (db.kind !== 'indexeddb') throw new Error('IndexedDB is not available');
      await db.db.put('worlds', { id: 'e2e-world' });
      for (let i = 0; i < outbox; i += 1) {
        await db.db.add('outbox', { id: `e2e-op-${String(i)}`, userId: id, state: 'pending' });
      }
    },
    attach(c, s, logout, localData) {
      local = localData ?? null;
      controller = c;
      logoutAction = logout ?? null;
      store = s;
      idb = createGuardedIndexedDb(s);
      if (state === 'recovery') {
        // `start()` subscribes synchronously, so the recovery event reaches the machine
        // before the first read ends.
        queueMicrotask(() => {
          auth.simulateRecoveryLink(userId);
        });
      }
    },
  };
  (target as unknown as E2eWindow)[E2E_HOOK_NAME] = hook;
  return { auth, hook };
}
