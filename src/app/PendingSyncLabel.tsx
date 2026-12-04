import { AlertTriangle, Clock } from 'lucide-react';
import { createSyncStore, useOptionalProtectedStores, useStoreSelector } from '../state';

const EMPTY_SYNC = createSyncStore();

export type PendingSyncState = 'pending' | 'attention' | null;

/**
 * Whether the device still holds an operation that has not reached the account for this item.
 * A quarantined operation (set aside as damaged) will not be sent, so it is reported as needing
 * attention and wins over any other operation for the same item.
 */
export function usePendingSync(targetId: string): PendingSyncState {
  const stores = useOptionalProtectedStores();
  return useStoreSelector(stores?.sync ?? EMPTY_SYNC, (s): PendingSyncState => {
    let found: PendingSyncState = null;
    for (const op of s.operations) {
      if (op.targetId !== targetId) continue;
      if (op.state === 'quarantined') return 'attention';
      found = 'pending';
    }
    return found;
  });
}

export const PENDING_SYNC_TEXT = 'Pending sync';
export const NOT_SYNCED_TEXT = 'Not synced, needs attention';

/**
 * Marks a record that was saved on this device and has not been confirmed by the account (R-16.3
 * AC2). It disappears after the push succeeded. It renders nothing without device sync.
 */
export function PendingSyncLabel({ id }: { id: string }) {
  const state = usePendingSync(id);
  if (state === null) return null;
  const attention = state === 'attention';
  return (
    <span
      data-pending-sync={state}
      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-xs text-fg-muted"
    >
      {attention ? (
        <AlertTriangle aria-hidden="true" size={12} />
      ) : (
        <Clock aria-hidden="true" size={12} />
      )}
      {attention ? NOT_SYNCED_TEXT : PENDING_SYNC_TEXT}
    </span>
  );
}
