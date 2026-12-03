import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { LocalDataService } from '../services/localData';
import {
  createPersistentStores,
  createProtectedStoresManager,
  type ProtectedStores,
  type ProtectedStoresManager,
} from './protectedStores';
import { createSessionStore, type SessionState } from './session';
import type { Store } from './store';

const SessionContext = createContext<Store<SessionState> | null>(null);
const ManagerContext = createContext<ProtectedStoresManager | null>(null);
const BundleContext = createContext<ProtectedStores | null>(null);

export function SessionStoreProvider({
  store,
  children,
}: {
  store?: Store<SessionState>;
  children: ReactNode;
}) {
  const [created] = useState(() => store ?? createSessionStore());
  return <SessionContext value={store ?? created}>{children}</SessionContext>;
}

export function useSessionStore(): Store<SessionState> {
  const store = useContext(SessionContext);
  if (!store) throw new Error('useSessionStore must be used inside SessionStoreProvider');
  return store;
}

/** Like `useSessionStore`, but returns null outside a provider. For chrome that may render without one. */
export function useOptionalSessionStore(): Store<SessionState> | null {
  return useContext(SessionContext);
}

/** With `localData` the stores keep the user's worlds in the user's database on this device. */
export function ProtectedStoresProvider({
  localData,
  children,
}: {
  localData?: LocalDataService;
  children: ReactNode;
}) {
  const session = useSessionStore();
  const [manager] = useState(() =>
    createProtectedStoresManager(
      session,
      localData ? (userId) => createPersistentStores(userId, localData) : undefined,
    ),
  );

  useEffect(() => {
    manager.start();
    return () => {
      manager.stop();
    };
  }, [manager]);

  const bundle = useSyncExternalStore(manager.subscribe, manager.getSnapshot, manager.getSnapshot);
  return (
    <ManagerContext value={manager}>
      <BundleContext value={bundle}>{children}</BundleContext>
    </ManagerContext>
  );
}

/** Renders children only while a protected bundle exists. */
export function ProtectedStoresGate({
  fallback = null,
  children,
}: {
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const manager = useContext(ManagerContext);
  if (!manager) throw new Error('ProtectedStoresGate must be used inside ProtectedStoresProvider');
  const bundle = useContext(BundleContext);
  return bundle ? <>{children}</> : <>{fallback}</>;
}

/** Programming error to call outside a gate: throws. */
export function useProtectedStores(): ProtectedStores {
  const bundle = useContext(BundleContext);
  if (!bundle) throw new Error('useProtectedStores must be used inside ProtectedStoresGate');
  return bundle;
}

/** Like `useProtectedStores`, but returns null without a bundle. For chrome that may render without one. */
export function useOptionalProtectedStores(): ProtectedStores | null {
  return useContext(BundleContext);
}

/** Drops the in-memory stores of the signed-in user and starts empty ones. */
export function useResetProtectedStores(): () => void {
  const manager = useContext(ManagerContext);
  return () => {
    manager?.reset();
  };
}
