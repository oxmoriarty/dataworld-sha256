import { AuthGate } from './app/AuthGate';
import { routes } from './app/routes';
import { ServiceWorkerUi } from './app/pwa/ServiceWorkerUi';
import {
  ProtectedStoresProvider,
  SessionStoreProvider,
  type SessionState,
  type Store,
} from './state';

/**
 * `session` is the store the session controller writes to. Without one the app starts signed
 * out, which is what tests and a missing backend configuration need.
 */
export function App({ session }: { session?: Store<SessionState> }) {
  return (
    <SessionStoreProvider store={session}>
      <ProtectedStoresProvider>
        <ServiceWorkerUi />
        <AuthGate routes={routes} />
      </ProtectedStoresProvider>
    </SessionStoreProvider>
  );
}
