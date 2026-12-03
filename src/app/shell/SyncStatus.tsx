import { CloudOff, RefreshCw, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import {
  createSyncStore,
  createWorldStore,
  useOptionalProtectedStores,
  useStoreSelector,
  type ProtectedStores,
} from '../../state';
import { secondaryButtonClass } from '../public/FormField';

// Stand-ins so the hooks run unconditionally when there is no bundle.
const EMPTY_SYNC = createSyncStore();
const EMPTY_WORLD = createWorldStore();

/** The chip text for the sync state. "Synced" needs a completed pull and an empty queue. */
export function syncChipText(input: {
  readonly status: 'idle' | 'syncing' | 'offline' | 'cloud_unavailable';
  readonly pending: number;
  readonly attention: number;
  readonly lastSyncedAt: number | null;
}): string {
  const changes = (n: number): string => `${String(n)} change${n === 1 ? '' : 's'}`;
  if (input.status === 'syncing') return 'Sync: syncing';
  if (input.status === 'offline') {
    return input.pending > 0
      ? `Sync: offline, ${changes(input.pending)} saved on this device`
      : 'Sync: offline';
  }
  if (input.status === 'cloud_unavailable') {
    return input.pending > 0
      ? `Sync: cloud unavailable, ${changes(input.pending)} saved on this device`
      : 'Sync: cloud unavailable';
  }
  if (input.attention > 0) return `Sync: needs attention (${String(input.attention)})`;
  if (input.pending > 0) return `Sync: ${changes(input.pending)} waiting to sync`;
  return input.lastSyncedAt === null ? 'Sync: not synced yet' : 'Sync: synced';
}

function DeviceSyncChip({ stores, chipClass }: { stores: ProtectedStores; chipClass: string }) {
  const status = useStoreSelector(stores.sync, (s) => s.status);
  const pending = useStoreSelector(stores.sync, (s) => s.pendingOperations);
  const attention = useStoreSelector(stores.sync, (s) => s.attentionOperations);
  const lastSyncedAt = useStoreSelector(stores.sync, (s) => s.lastSyncedAt);
  const [busy, setBusy] = useState(false);
  const offline = status === 'offline';
  const Icon = status === 'syncing' ? RefreshCw : attention > 0 ? TriangleAlert : CloudOff;
  const text = syncChipText({ status, pending, attention, lastSyncedAt });
  return (
    <>
      <p role="status" className={chipClass}>
        <Icon aria-hidden="true" size={16} />
        {text}
        {lastSyncedAt === null ? null : (
          <span className="sr-only">. Last synced {new Date(lastSyncedAt).toLocaleString()}</span>
        )}
      </p>
      <button
        type="button"
        className={`${secondaryButtonClass} !text-fg`}
        disabled={busy || status === 'syncing' || offline}
        aria-describedby={offline ? 'sync-now-reason' : undefined}
        onClick={() => {
          setBusy(true);
          void (stores.syncNow?.() ?? Promise.resolve(false)).finally(() => {
            setBusy(false);
          });
        }}
      >
        Sync now
      </button>
      {offline ? (
        <span id="sync-now-reason" className="sr-only">
          You are offline. Syncing needs a connection.
        </span>
      ) : null}
    </>
  );
}

/**
 * The header's sync indicator and "Sync now" button. Without device sync (unit tests, a browser
 * that cannot store data) nothing is synced and the chip says so. The full status display with
 * per-world states and diagnostics is P17.8.
 */
export function SyncStatus({ chipClass }: { chipClass: string }) {
  const stores = useOptionalProtectedStores();
  if (!stores?.deviceSync) {
    return (
      <p role="status" className={chipClass}>
        <CloudOff aria-hidden="true" size={16} />
        Sync: not connected
      </p>
    );
  }
  return <DeviceSyncChip stores={stores} chipClass={chipClass} />;
}

/** Tells the user which worlds were deleted in the cloud while this device still had changes for them. */
export function DeletedInCloudNotice() {
  const stores = useOptionalProtectedStores();
  const ids = useStoreSelector(stores?.sync ?? EMPTY_SYNC, (s) => s.deletedInCloud.join(','));
  const worlds = useStoreSelector(stores?.world ?? EMPTY_WORLD, (s) => s.worlds);
  if (!stores?.discardDeletedWorld || ids === '') return null;
  return (
    <ul
      className="mx-auto max-w-6xl space-y-2 px-4 py-2 text-sm"
      aria-label="Worlds deleted in the cloud"
    >
      {ids.split(',').map((id) => {
        const name = worlds.find((w) => w.summary.id === id)?.summary.name ?? 'A world';
        return (
          <li key={id} className="flex flex-wrap items-center gap-2" role="alert">
            <TriangleAlert aria-hidden="true" size={16} />
            <span>
              “{name}” was deleted in your account. Changes made on this device are on hold and were
              not sent. Export a backup from Backup &amp; Data to keep it, or discard it here.
            </span>
            <DiscardDeletedWorld
              name={name}
              onDiscard={() => void stores.discardDeletedWorld?.(id)}
            />
          </li>
        );
      })}
    </ul>
  );
}

/** The text of the confirmation step: it names what is lost (R-17.5 AC3). */
export function discardConfirmText(name: string): string {
  return `Discard “${name}” on this device? This removes the world and every change made on this device that was not sent. They cannot be recovered unless you exported a backup first. Your account is unaffected.`;
}

/** Discard is a choice, never a default (R-17.6 AC3): it asks first and says what will be lost. */
export function DiscardDeletedWorld({ name, onDiscard }: { name: string; onDiscard: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button
        type="button"
        className={secondaryButtonClass}
        onClick={() => {
          setConfirming(true);
        }}
      >
        Discard this world on this device
      </button>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2" data-testid="discard-confirm">
      <span>{discardConfirmText(name)}</span>
      <button type="button" className={secondaryButtonClass} onClick={onDiscard}>
        Discard and lose unsent changes
      </button>
      <button
        type="button"
        className={secondaryButtonClass}
        onClick={() => {
          setConfirming(false);
        }}
      >
        Keep it
      </button>
    </span>
  );
}
