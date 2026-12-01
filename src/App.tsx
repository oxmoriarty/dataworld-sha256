import { routes } from './app/routes';
import { Router } from './app/router/Router';
import { ProtectedStoresProvider, SessionStoreProvider } from './state';

export function App() {
  return (
    <SessionStoreProvider>
      <ProtectedStoresProvider>
        <Router routes={routes} />
      </ProtectedStoresProvider>
    </SessionStoreProvider>
  );
}
