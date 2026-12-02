import {
  browserNetworkSource,
  createSessionController,
  createSessionStore,
  sessionActions,
  type SessionController,
  type SessionState,
  type Store,
} from '../../state';
import type { AuthService } from '../../services/auth';
import { createAppAuth } from './createAppAuth';

export interface AppSession {
  auth: AuthService;
  store: Store<SessionState>;
  controller: SessionController;
}

/** One controller for the page. The store starts in `initializing` until the first read ends. */
export function createAppSession(auth: AuthService = createAppAuth()): AppSession {
  const store = createSessionStore(sessionActions.initializing());
  const controller = createSessionController({ auth, network: browserNetworkSource(), store });
  return { auth, store, controller };
}

/** Starts the controller and disposes it when the page goes away for good. */
export function startAppSession(session: AppSession): void {
  void session.controller.start();
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) session.controller.dispose();
  });
}
