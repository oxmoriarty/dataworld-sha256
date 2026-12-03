import {
  browserNetworkSource,
  createSessionController,
  createSessionStore,
  sessionActions,
  type SessionController,
  type SessionState,
  type Store,
} from '../../state';
import { createLocalDataOwner, type LocalDataOwner } from '../../adapters/local/localDataOwner';
import type { AuthResult, AuthService, LogoutScope } from '../../services/auth';
import { createAppAuth } from './createAppAuth';
import { createCrossTabSync } from './crossTab';

export interface AppSession {
  auth: AuthService;
  store: Store<SessionState>;
  controller: SessionController;
  /** The local cache of the signed-in user. It closes its database when the session ends. */
  localData: LocalDataOwner;
  /** Logs out through the controller, then tells the other tabs. The scope is required. */
  logout: (scope: LogoutScope) => Promise<AuthResult<void>>;
  /** Sets the new password in the recovery state and moves the session state. */
  completeReset: (newPassword: string) => Promise<AuthResult<void>>;
  /** Stops the controller and closes the cross-tab channel. */
  dispose: () => void;
}

/** One controller for the page. The store starts in `initializing` until the first read ends. */
export function createAppSession(auth: AuthService = createAppAuth()): AppSession {
  const store = createSessionStore(sessionActions.initializing());
  const controller = createSessionController({ auth, network: browserNetworkSource(), store });
  const owner = createLocalDataOwner({ session: store, outbox: true });
  const stopOwner = owner.start();
  const crossTab = createCrossTabSync({
    onSignedOut: () => {
      controller.signedOutElsewhere();
    },
  });
  return {
    auth,
    store,
    controller,
    localData: owner,
    async logout(scope) {
      const result = await controller.logout(scope);
      if (result.ok) crossTab.announceSignedOut();
      return result;
    },
    completeReset: (newPassword) => controller.completePasswordReset(newPassword),
    dispose() {
      crossTab.dispose();
      controller.dispose();
      stopOwner();
    },
  };
}

/** Starts the controller and disposes it when the page goes away for good. */
export function startAppSession(session: AppSession): void {
  void session.controller.start();
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) session.dispose();
  });
}
