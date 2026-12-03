import {
  CompleteResetProvider,
  LogoutProvider,
  type CompleteResetAction,
  type LogoutAction,
} from './app/auth/SessionActionsContext';
import { LocalDataProvider } from './app/auth/LocalDataContext';
import { AuthServiceProvider } from './app/auth/AuthServiceContext';
import { AuthGate } from './app/AuthGate';
import { ErrorBoundary } from './app/ErrorBoundary';
import { routes } from './app/routes';
import { ServiceWorkerUi } from './app/pwa/ServiceWorkerUi';
import type { AuthService } from './services/auth';
import type { CloudBackend } from './services/cloud/CloudBackend';
import type { LocalDataService } from './services/localData';
import {
  ProtectedStoresProvider,
  SessionStoreProvider,
  type SessionState,
  type Store,
} from './state';

/**
 * `session` is the store the session controller writes to. Without one the app starts signed
 * out, which is what tests and a missing backend configuration need. `auth` is the service the
 * public auth views call. `logout` ends the session (controller plus tab broadcast). `completeReset` sets a new password in the recovery state and moves the session state. Without a service they get a service that reports the cloud as unavailable.
 */
export function App({
  session,
  auth,
  logout,
  completeReset,
  localData,
  cloud,
}: {
  session?: Store<SessionState>;
  auth?: AuthService;
  logout?: LogoutAction;
  completeReset?: CompleteResetAction;
  localData?: LocalDataService;
  /** Present only when cloud worlds are switched on (`docs/cloud-mode.md`). */
  cloud?: CloudBackend;
}) {
  return (
    <ErrorBoundary level="app">
      <SessionStoreProvider store={session}>
        <ProtectedStoresProvider
          {...(localData ? { localData } : {})}
          {...(cloud ? { cloud } : {})}
        >
          <ServiceWorkerUi />
          <AuthServiceProvider auth={auth}>
            <LogoutProvider logout={logout}>
              <CompleteResetProvider completeReset={completeReset}>
                <LocalDataProvider localData={localData}>
                  <AuthGate routes={routes} />
                </LocalDataProvider>
              </CompleteResetProvider>
            </LogoutProvider>
          </AuthServiceProvider>
        </ProtectedStoresProvider>
      </SessionStoreProvider>
    </ErrorBoundary>
  );
}
