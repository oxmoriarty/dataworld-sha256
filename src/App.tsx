import { AuthServiceProvider } from './app/auth/AuthServiceContext';
import { AuthGate } from './app/AuthGate';
import { routes } from './app/routes';
import { ServiceWorkerUi } from './app/pwa/ServiceWorkerUi';
import type { AuthService } from './services/auth';
import {
  ProtectedStoresProvider,
  SessionStoreProvider,
  type SessionState,
  type Store,
} from './state';

/**
 * `session` is the store the session controller writes to. Without one the app starts signed
 * out, which is what tests and a missing backend configuration need. `auth` is the service the
 * public auth views call. Without one they get a service that reports the cloud as unavailable.
 */
export function App({ session, auth }: { session?: Store<SessionState>; auth?: AuthService }) {
  return (
    <SessionStoreProvider store={session}>
      <ProtectedStoresProvider>
        <ServiceWorkerUi />
        <AuthServiceProvider auth={auth}>
          <AuthGate routes={routes} />
        </AuthServiceProvider>
      </ProtectedStoresProvider>
    </SessionStoreProvider>
  );
}
