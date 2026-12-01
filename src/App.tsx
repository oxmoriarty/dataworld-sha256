import { routes } from './app/routes';
import { ServiceWorkerUi } from './app/pwa/ServiceWorkerUi';
import { Router } from './app/router/Router';
import { ProtectedStoresProvider, SessionStoreProvider } from './state';

export function App() {
  return (
    <SessionStoreProvider>
      <ProtectedStoresProvider>
        <ServiceWorkerUi />
        <Router routes={routes} />
      </ProtectedStoresProvider>
    </SessionStoreProvider>
  );
}
