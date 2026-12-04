import { Clock } from 'lucide-react';
import { createSyncStore, useOptionalProtectedStores, useStoreSelector } from '../state';

const EMPTY_SYNC = createSyncStore();

/** Whether the device still holds an operation that has not reached the account for this item. */
export function usePendingSync(targetId: string): boolean {
  const stores = useOptionalProtectedStores();
  return useStoreSelector(stores?.sync ?? EMPTY_SYNC, (s) =>
    s.operations.some((op) => op.targetId === targetId && op.state !== 'quarantined'),
  );
}

export const PENDING_SYNC_TEXT = 'Pending sync';

/**
 * Marks a record that was saved on this device and has not been confirmed by the account (R-16.3
 * AC2). It disappears after the push succeeded. It renders nothing without device sync.
 */
export function PendingSyncLabel({ id }: { id: string }) {
  const pending = usePendingSync(id);
  if (!pending) return null;
  return (
    <span
      data-pending-sync
      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-xs text-fg-muted"
    >
      <Clock aria-hidden="true" size={12} />
      {PENDING_SYNC_TEXT}
    </span>
  );
}
