import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { CloudBackend } from '../services/cloud/CloudBackend';
import type { LocalDataService } from '../services/localData';
import {
  createCloudStores,
  createPersistentStores,
  createSyncedStores,
  createProtectedStoresManager,
  type ProtectedStores,
  type ProtectedStoresManager,
} from './protectedStores';
import { createSessionStore, sessionUserId, type SessionState } from './session';
import type { Store } from './store';

const SessionContext = createContext<Store<SessionState> | null>(null);
const ManagerContext = createContext<ProtectedStoresManager | null>(null);
const BundleContext = createContext<ProtectedStores | null>(null);

/** The local data of the signed-in user was deleted by another tab of this browser. */
export interface ClearedElsewhereNotice {
  readonly visible: boolean;
  readonly dismiss: () => void;
}
const NoticeContext = createContext<ClearedElsewhereNotice>({
  visible: false,
  dismiss: () => undefined,
});

/** For the shell: whether to show "cleared in another tab", and how to dismiss it. */
export function useClearedElsewhereNotice(): ClearedElsewhereNotice {
  return useContext(NoticeContext);
}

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

function syncedFactory(
  cloud: CloudBackend,
  localData: LocalDataService,
  session: Store<SessionState>,
  initialSync: boolean,
): (userId: string) => ProtectedStores {
  return (userId) =>
    createSyncedStores(userId, cloud, localData, {
      sessionUserId: () => sessionUserId(session.getState()),
      initialSync,
    });
}

/**
 * With `localData` the stores keep the user's worlds in the user's database on this device. With
 * both (every real build) worlds are kept on the device and synced to the account: writes go to
 * the device and queue operations, and the sync controller sends them (design 16, item 1). With
 * `cloud` alone (unit tests) worlds are written through to the cloud, with no device copy.
 */
export function ProtectedStoresProvider({
  localData,
  cloud,
  children,
}: {
  localData?: LocalDataService;
  cloud?: CloudBackend;
  children: ReactNode;
}) {
  const session = useSessionStore();
  const [manager] = useState(() =>
    createProtectedStoresManager(
      session,
      cloud
        ? localData
          ? syncedFactory(cloud, localData, session, true)
          : (userId) => createCloudStores(userId, cloud)
        : localData
          ? (userId) => createPersistentStores(userId, localData)
          : undefined,
      // After "Clear local data" the device was emptied on purpose: do not download it again at once.
      cloud && localData ? syncedFactory(cloud, localData, session, false) : undefined,
    ),
  );

  /** The user whose local data another tab deleted. Null when there is nothing to tell. */
  const [clearedFor, setClearedFor] = useState<string | null>(null);

  useEffect(() => {
    manager.start();
    return () => {
      manager.stop();
    };
  }, [manager]);

  useEffect(() => {
    if (!localData) return;
    // Another tab deleted this user's database. Drop everything held in memory from it (worlds,
    // selection, runs, layout tracking) through the same reset as "Clear local data", so no later
    // edit can write into a world that no longer exists, and say so. Only the signed-in user's
    // own bundle is reset.
    return localData.onClearedElsewhere((userId) => {
      if (
        manager.getSnapshot()?.userId !== userId ||
        sessionUserId(session.getState()) !== userId
      ) {
        return;
      }
      manager.reset();
      setClearedFor(userId);
    });
  }, [localData, manager, session]);

  useEffect(() => {
    // Signing out (or another user) takes precedence: the notice never outlives the session it is about.
    const forget = (): void => {
      setClearedFor((shown) =>
        shown !== null && sessionUserId(session.getState()) !== shown ? null : shown,
      );
    };
    return session.subscribe(forget);
  }, [session]);

  const dismiss = useCallback(() => {
    setClearedFor(null);
  }, []);
  const notice = useMemo(() => ({ visible: clearedFor !== null, dismiss }), [clearedFor, dismiss]);

  const bundle = useSyncExternalStore(manager.subscribe, manager.getSnapshot, manager.getSnapshot);
  return (
    <ManagerContext value={manager}>
      <BundleContext value={bundle}>
        <NoticeContext value={notice}>{children}</NoticeContext>
      </BundleContext>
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
