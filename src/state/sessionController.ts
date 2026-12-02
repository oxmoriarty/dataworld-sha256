/**
 * Session state machine (design 3.5). Drives the SessionStore from AuthService reads and events
 * and from network changes. It holds no token and logs nothing.
 *
 * Offline versus expired: only a definitive refresh rejection (`rejected`) or a sign-out the
 * user did not ask for moves to `expired`. A lost network or a server error keeps
 * `authenticated-offline`.
 */
import { authFailure, type AuthEvent, type AuthResult, type AuthService } from '../services/auth';
import type { LogoutScope, SessionRead } from '../services/auth';
import { err } from '../core/result';
import { createSessionStore, sessionActions, type SessionState } from './session';
import type { ReadableStore, Store } from './store';

type Status = SessionState['status'];

const ALLOWED: Readonly<Record<Status, readonly Status[]>> = {
  initializing: [
    'unauthenticated',
    'authenticated',
    'authenticated-offline',
    'expired',
    'recovery',
  ],
  unauthenticated: ['authenticated', 'recovery'],
  authenticated: [
    'authenticated',
    'authenticated-offline',
    'expired',
    'recovery',
    'unauthenticated',
  ],
  'authenticated-offline': [
    'authenticated',
    'authenticated-offline',
    'expired',
    'recovery',
    'unauthenticated',
  ],
  expired: ['authenticated', 'recovery', 'unauthenticated'],
  recovery: ['authenticated', 'authenticated-offline', 'unauthenticated'],
};

/** True when the machine may move from `from` to `to`. `initializing` is never re-entered. */
export function isAllowedTransition(from: Status, to: Status): boolean {
  return ALLOWED[from].includes(to);
}

function sameState(a: SessionState, b: SessionState): boolean {
  if (a.status !== b.status) return false;
  if (a.status === 'initializing' || a.status === 'unauthenticated' || a.status === 'recovery') {
    return true;
  }
  return (
    'userId' in b &&
    a.userId === b.userId &&
    (a.status !== 'authenticated-offline' ||
      (a.cloudUnavailable ?? false) ===
        (b.status === 'authenticated-offline' && (b.cloudUnavailable ?? false)))
  );
}

export interface NetworkSource {
  isOnline: () => boolean;
  /** Calls back with the new connectivity. Returns the disposer. */
  subscribe: (callback: (online: boolean) => void) => () => void;
}

/** Browser connectivity from `navigator.onLine` and the window online and offline events. */
export function browserNetworkSource(): NetworkSource {
  return {
    isOnline: () => navigator.onLine,
    subscribe(callback) {
      const onOnline = (): void => {
        callback(true);
      };
      const onOffline = (): void => {
        callback(false);
      };
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      return () => {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      };
    },
  };
}

export interface SessionController extends ReadableStore<SessionState> {
  /** Reads the stored session and starts listening. Safe to call once. */
  start: () => Promise<void>;
  /** Re-reads the session while authenticated or offline. Other states are untouched. */
  revalidate: () => Promise<void>;
  /** Explicit scope, no default. On failure the state is unchanged. */
  logout: (scope: LogoutScope) => Promise<AuthResult<void>>;
  /**
   * Another tab of this browser signed out. Moves an authenticated session to `unauthenticated`
   * without calling the Auth service (the other tab already did) and without any broadcast.
   */
  signedOutElsewhere: () => void;
  /** Only valid in `recovery`. On success the state becomes `authenticated`. */
  completePasswordReset: (newPassword: string) => Promise<AuthResult<void>>;
  /** Removes every subscription and listener. Later events and reads are ignored. */
  dispose: () => void;
}

export interface SessionControllerOptions {
  auth: AuthService;
  network: NetworkSource;
  /** Defaults to a new store that starts in `initializing`. */
  store?: Store<SessionState>;
}

export function createSessionController(options: SessionControllerOptions): SessionController {
  const { auth, network } = options;
  const ownsStore = options.store === undefined;
  const store = options.store ?? createSessionStore(sessionActions.initializing());

  let epoch = 0;
  let started = false;
  let disposed = false;
  let loggingOut = false;
  const disposers: (() => void)[] = [];

  /** The only writer. Rejects invalid transitions and no-op writes. */
  const commit = (next: SessionState): boolean => {
    if (disposed) return false;
    const current = store.getState();
    if (!isAllowedTransition(current.status, next.status)) return false;
    if (sameState(current, next)) return false;
    epoch += 1;
    store.setState(next);
    return true;
  };

  const authenticatedFor = (userId: string): SessionState =>
    network.isOnline()
      ? sessionActions.authenticated(userId)
      : sessionActions.authenticatedOffline(userId);

  const applyRead = (read: SessionRead): void => {
    switch (read.kind) {
      case 'none':
        commit(sessionActions.unauthenticated());
        return;
      case 'session':
        commit(authenticatedFor(read.userId));
        return;
      case 'unreachable':
        commit(
          sessionActions.authenticatedOffline(read.userId, read.reason === 'cloud_unavailable'),
        );
        return;
      case 'rejected':
        commit(
          read.userId === null
            ? sessionActions.unauthenticated()
            : sessionActions.expired(read.userId),
        );
        return;
    }
  };

  /** Applies a read unless an event changed the state while it was in flight. */
  const readAndApply = async (): Promise<void> => {
    const startedAt = epoch;
    const read = await auth.currentSession();
    if (disposed || epoch !== startedAt) return;
    applyRead(read);
  };

  const onAuthEvent = (event: AuthEvent): void => {
    const state = store.getState();
    switch (event.type) {
      case 'password_recovery':
        commit(sessionActions.recovery());
        return;
      case 'signed_in':
        // In recovery only the reset form is allowed, whatever sign-in events follow.
        if (state.status === 'unauthenticated' || state.status === 'expired') {
          // A fresh sign-in needed the network.
          commit(sessionActions.authenticated(event.userId));
        } else if (state.status !== 'recovery') {
          commit(authenticatedFor(event.userId));
        }
        return;
      case 'token_refreshed':
        if (state.status === 'authenticated' || state.status === 'authenticated-offline') {
          commit(sessionActions.authenticated(event.userId));
        }
        return;
      case 'signed_out':
        if (state.status === 'authenticated' || state.status === 'authenticated-offline') {
          // Not started here (logout() handles that), so the session ended elsewhere or was revoked.
          commit(
            loggingOut ? sessionActions.unauthenticated() : sessionActions.expired(state.userId),
          );
        } else if (state.status === 'recovery') {
          commit(sessionActions.unauthenticated());
        }
        // While `initializing` the SDK announces a failed refresh as a sign-out before the read
        // returns. The read result decides (it knows the owner), so the event is ignored.
        return;
      case 'initial_session':
      case 'user_updated':
        // The initial read drives the first state. Profile changes do not change the state.
        return;
    }
  };

  const onNetwork = (online: boolean): void => {
    const state = store.getState();
    if (!online) {
      if (state.status === 'authenticated')
        commit(sessionActions.authenticatedOffline(state.userId));
      return;
    }
    if (state.status === 'authenticated-offline') void revalidate();
  };

  async function revalidate(): Promise<void> {
    const { status } = store.getState();
    if (status !== 'authenticated' && status !== 'authenticated-offline') return;
    await readAndApply();
  }

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    isDestroyed: store.isDestroyed,

    async start() {
      if (started || disposed) return;
      started = true;
      disposers.push(auth.onChange(onAuthEvent), network.subscribe(onNetwork));
      await readAndApply();
    },

    revalidate,

    async logout(scope) {
      loggingOut = true;
      try {
        const result = await auth.logout(scope);
        if (result.ok) commit(sessionActions.unauthenticated());
        return result;
      } finally {
        loggingOut = false;
      }
    },

    signedOutElsewhere() {
      const { status } = store.getState();
      if (status === 'authenticated' || status === 'authenticated-offline') {
        commit(sessionActions.unauthenticated());
      }
    },

    async completePasswordReset(newPassword) {
      if (store.getState().status !== 'recovery') return err(authFailure('session_required'));
      const result = await auth.completePasswordReset(newPassword);
      if (!result.ok) return result;
      const read = await auth.currentSession();
      if (disposed) return result;
      if (read.kind === 'session') commit(authenticatedFor(read.userId));
      else if (read.kind === 'none' || read.kind === 'rejected')
        commit(sessionActions.unauthenticated());
      else
        commit(
          sessionActions.authenticatedOffline(read.userId, read.reason === 'cloud_unavailable'),
        );
      return result;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const dispose of disposers.splice(0)) dispose();
      if (ownsStore) store.destroy();
    },
  };
}
