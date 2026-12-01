import { createStore, type Store } from './store';

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'cloud_unavailable';

export interface SyncState {
  readonly status: SyncStatus;
  readonly pendingOperations: number;
}

export function createSyncStore(): Store<SyncState> {
  return createStore<SyncState>({ status: 'idle', pendingOperations: 0 });
}

export const syncActions = {
  setStatus: (store: Store<SyncState>, status: SyncStatus): void => {
    store.setState((s) => ({ ...s, status }));
  },
  setPendingOperations: (store: Store<SyncState>, pendingOperations: number): void => {
    store.setState((s) => ({ ...s, pendingOperations }));
  },
};
