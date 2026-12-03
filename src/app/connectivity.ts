import { useSyncExternalStore } from 'react';
import { useOptionalProtectedStores } from '../state';
import { createSyncStore } from '../state/sync';
import { useStoreSelector } from '../state/useStoreSelector';

function subscribe(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

const read = (): boolean => navigator.onLine;

/** Whether the browser reports a connection (`navigator.onLine` and the online and offline events). */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, read, () => true);
}

export type Connectivity = 'online' | 'offline' | 'cloud_unavailable';

const EMPTY_SYNC = createSyncStore();

/**
 * What a control that needs the cloud should assume. `cloud_unavailable` means the browser is
 * online but the last sync could not reach the service (R-17.5 AC5): it is not the same as offline.
 */
export function useConnectivity(): Connectivity {
  const online = useOnline();
  const stores = useOptionalProtectedStores();
  const status = useStoreSelector(stores?.sync ?? EMPTY_SYNC, (s) => s.status);
  if (!online) return 'offline';
  return status === 'cloud_unavailable' ? 'cloud_unavailable' : 'online';
}
