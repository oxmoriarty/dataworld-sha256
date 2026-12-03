/**
 * Test wiring for components that read the device-sync stores: the real provider with a fake
 * cloud and a fake IndexedDB, signed in as `TEST_USER`. TEST SUPPORT ONLY.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { useEffect, type ReactNode } from 'react';
import { createLocalDataOwner } from '../adapters/local/localDataOwner';
import {
  ProtectedStoresGate,
  ProtectedStoresProvider,
  SessionStoreProvider,
  createSessionStore,
  sessionActions,
  useProtectedStores,
  type ProtectedStores,
} from '../state';
import { createFakeCloudBackend, TEST_USER } from './fakeCloud';

export interface SyncedApp {
  readonly stores: () => ProtectedStores;
  readonly Wrapper: (props: { children: ReactNode }) => ReactNode;
}

export function createSyncedApp(): SyncedApp {
  const factory = new IDBFactory();
  const session = createSessionStore(sessionActions.authenticated(TEST_USER));
  const owner = createLocalDataOwner({ session, factory: () => factory, outbox: true });
  const backend = createFakeCloudBackend();
  const held: { bundle: ProtectedStores | null } = { bundle: null };
  function Probe() {
    const stores = useProtectedStores();
    useEffect(() => {
      held.bundle = stores;
    }, [stores]);
    return null;
  }
  return {
    stores: () => {
      if (!held.bundle) throw new Error('no bundle');
      return held.bundle;
    },
    Wrapper: ({ children }) => (
      <SessionStoreProvider store={session}>
        <ProtectedStoresProvider localData={owner} cloud={backend.cloud}>
          <ProtectedStoresGate>
            <Probe />
            {children}
          </ProtectedStoresGate>
        </ProtectedStoresProvider>
      </SessionStoreProvider>
    ),
  };
}
