import { CloudOff, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import {
  createSyncStore,
  createWorldStore,
  useOptionalProtectedStores,
  useStoreSelector,
  type ProtectedStores,
  type SyncHold,
} from '../../state';
import { useOnline } from '../connectivity';
import { offlineReason } from '../connectivityOnly';
import { secondaryButtonClass } from '../public/FormField';
import { SyncDiagnostics, SYNC_DETAILS_ID } from './SyncDiagnostics';
import { SYNC_STATE_ICON } from './syncIcons';
import {
  attentionReason,
  changes,
  clockTime,
  effectiveHold,
  nextAttemptOf,
  type SyncStateKind,
} from './syncDisplay';

// Stand-ins so the hooks run unconditionally when there is no bundle.
const EMPTY_SYNC = createSyncStore();
const EMPTY_WORLD = createWorldStore();

/** The chip text for the sync state. "Synced" needs a completed pull and an empty queue. */
export function syncChipText(input: {
  readonly status: 'idle' | 'syncing' | 'offline' | 'cloud_unavailable';
  readonly pending: number;
  readonly attention: number;
  readonly lastSyncedAt: number | null;
  /** A short fixed reason for "needs attention", for example "cloud storage full". */
  readonly reason?: string | null;
  /** Why the queue waits although the cloud answers (design 5.5). */
  readonly hold?: SyncHold;
  /** When the waiting operations are tried again, for the `retrying` hold. */
  readonly nextAttemptAt?: number | null;
}): string {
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
  if (input.hold === 'auth_required') return 'Sync: paused, sign in again';
  if (input.attention > 0) {
    const why = input.reason ? `: ${input.reason}` : '';
    return `Sync: needs attention${why} (${String(input.attention)})`;
  }
  if (input.hold === 'retrying') {
    return input.nextAttemptAt === undefined || input.nextAttemptAt === null
      ? 'Sync: retrying shortly'
      : `Sync: retrying, next attempt at ${clockTime(input.nextAttemptAt)}`;
  }
  if (input.pending > 0) return `Sync: ${changes(input.pending)} waiting to sync`;
  return input.lastSyncedAt === null ? 'Sync: not synced yet' : 'Sync: synced';
}

function chipKind(
  status: 'idle' | 'syncing' | 'offline' | 'cloud_unavailable',
  pending: number,
  attention: number,
  lastSyncedAt: number | null,
  hold: SyncHold = null,
): SyncStateKind {
  if (status === 'syncing') return 'syncing';
  if (status === 'offline') return 'offline';
  if (status === 'cloud_unavailable') return 'cloud_unavailable';
  if (hold === 'auth_required') return 'attention';
  if (attention > 0) return 'attention';
  if (hold === 'retrying') return 'pending';
  if (pending > 0) return 'pending';
  return lastSyncedAt === null ? 'not_synced_yet' : 'synced';
}

function DeviceSyncChip({
  stores,
  chipClass,
  open,
  onToggle,
}: {
  stores: ProtectedStores;
  chipClass: string;
  open: boolean;
  onToggle: () => void;
}) {
  const status = useStoreSelector(stores.sync, (s) => s.status);
  const pending = useStoreSelector(stores.sync, (s) => s.pendingOperations);
  const attention = useStoreSelector(stores.sync, (s) => s.attentionOperations);
  const lastSyncedAt = useStoreSelector(stores.sync, (s) => s.lastSyncedAt);
  const reason = useStoreSelector(stores.sync, (s) => attentionReason(s.operations));
  const operations = useStoreSelector(stores.sync, (s) => s.operations);
  const storedHold = useStoreSelector(stores.sync, (s) => s.hold);
  const hold = effectiveHold(storedHold, operations);
  const nextAttemptAt = nextAttemptOf(operations);
  const [busy, setBusy] = useState(false);
  // The browser's own report counts as well as the last run: the button is disabled the moment the
  // connection drops, before any run has noticed.
  const browserOnline = useOnline();
  const offline = status === 'offline' || !browserOnline;
  const Icon = SYNC_STATE_ICON[chipKind(status, pending, attention, lastSyncedAt, hold)];
  const text = syncChipText({
    status: !browserOnline && status !== 'syncing' ? 'offline' : status,
    pending,
    attention,
    lastSyncedAt,
    reason,
    hold,
    nextAttemptAt,
  });
  return (
    <>
      <p role="status" className={chipClass}>
        <button
          type="button"
          className="inline-flex items-center gap-2 rounded-md"
          aria-expanded={open}
          aria-controls={SYNC_DETAILS_ID}
          aria-label={`${text}${
            lastSyncedAt === null ? '' : `. Last synced ${new Date(lastSyncedAt).toLocaleString()}`
          }. Show details`}
          onClick={onToggle}
        >
          <Icon aria-hidden="true" size={16} />
          {text}
        </button>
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
          {offlineReason('syncNow')}
        </span>
      ) : null}
    </>
  );
}

/**
 * The header's sync indicator and "Sync now" button. Without device sync (unit tests, a browser
 * that cannot store data) nothing is synced and the chip says so. The chip is a button that opens
 * the details (`SyncDiagnostics`); the owner of `open` renders them where there is room.
 */
export function SyncStatus({
  chipClass,
  open = false,
  onToggle = () => undefined,
}: {
  chipClass: string;
  open?: boolean;
  onToggle?: () => void;
}) {
  const stores = useOptionalProtectedStores();
  if (!stores?.deviceSync) {
    return (
      <p role="status" className={chipClass}>
        <CloudOff aria-hidden="true" size={16} />
        Sync: not connected
      </p>
    );
  }
  return <DeviceSyncChip stores={stores} chipClass={chipClass} open={open} onToggle={onToggle} />;
}

/** The details panel, or nothing when there is no device sync. */
export function SyncDetails({ open }: { open: boolean }) {
  const stores = useOptionalProtectedStores();
  if (!open || !stores?.deviceSync) return null;
  return <SyncDiagnostics stores={stores} />;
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
