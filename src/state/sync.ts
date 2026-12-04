import { createStore, type Store } from './store';

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'cloud_unavailable';

/**
 * Why the outbox is waiting although the cloud is reachable (design 5.5): `retrying` (a temporary
 * error, the operation is tried again after a delay) or `auth_required` (the cloud refused the
 * session; the queue is paused until the same user signs in again). Null when nothing waits.
 */
export type SyncHold = 'retrying' | 'auth_required' | null;

/**
 * The minimal sync state the UI needs to be truthful (design 5.12 stage 3). The full status
 * display and the diagnostics panel come with P17.8.
 */
export interface SyncState {
  readonly status: SyncStatus;
  /** Operations waiting to be sent (`queued` or `in_progress`). */
  readonly pendingOperations: number;
  /** Operations that need the user: `failed`, `blocked` or `quarantined`. */
  readonly attentionOperations: number;
  /** When the last complete pull finished, or null. */
  readonly lastSyncedAt: number | null;
  /** Worlds deleted in the cloud that still have held operations on this device. */
  readonly deletedInCloud: readonly string[];
  readonly hold: SyncHold;
  /**
   * Ids of worlds and provenance records that the account holds with other content than this
   * device, although their content never changes (design 5.4). Nothing was overwritten.
   */
  readonly integrity: readonly string[];
}

export function createSyncStore(): Store<SyncState> {
  return createStore<SyncState>({
    status: 'idle',
    pendingOperations: 0,
    attentionOperations: 0,
    lastSyncedAt: null,
    deletedInCloud: [],
    hold: null,
    integrity: [],
  });
}

export const syncActions = {
  setStatus: (store: Store<SyncState>, status: SyncStatus): void => {
    store.setState((s) => ({ ...s, status }));
  },
  setIntegrity: (store: Store<SyncState>, integrity: readonly string[]): void => {
    store.setState((s) => ({ ...s, integrity }));
  },
  setHold: (store: Store<SyncState>, hold: SyncHold): void => {
    store.setState((s) => ({ ...s, hold }));
  },
  setPendingOperations: (store: Store<SyncState>, pendingOperations: number): void => {
    store.setState((s) => ({ ...s, pendingOperations }));
  },
  /** Replaces the counts and times read from the device after a change or a sync. */
  setSnapshot: (
    store: Store<SyncState>,
    snapshot: Pick<
      SyncState,
      'pendingOperations' | 'attentionOperations' | 'lastSyncedAt' | 'deletedInCloud'
    >,
  ): void => {
    store.setState((s) => ({ ...s, ...snapshot }));
  },
};
