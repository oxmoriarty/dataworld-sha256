import { useEffect, useId, useRef, useState } from 'react';
import { deleteAllMyData } from '../../services/storage/deleteAllData';
import { settleDeviceAfterDeletion } from '../../services/storage/deviceAfterDeletion';
import {
  ACCOUNT_UNAFFECTED,
  DELETE_ALL_ACCOUNT_NOTE,
  DELETE_ALL_INTRO,
  DELETE_ALL_DEVICE_NOTE,
  DELETE_ALL_LOCAL_NOTE,
  DELETE_ALL_PHRASE,
  ON_CHAIN_NOTICE,
  deleteAllSummary,
} from '../../services/storage/deletionWording';
import { capacityActions, type ProtectedStores } from '../../state';
import { useLocalData } from '../auth/LocalDataContext';
import { useConnectionGate } from '../connectivityOnly';
import { secondaryButtonClass } from '../public/FormField';

/**
 * "Delete all my data" (R-19.6 AC1 to AC3). Starts only after the user types the phrase and
 * presses the confirm button. It removes Storage objects first, then rows, and lists every failure.
 * It deletes the signed-in user's application data only and never the account.
 */
export function DeleteAllMyData({
  stores,
  onDeleted,
}: {
  stores: ProtectedStores;
  /** Called after a run that deleted something, so the app drops what it holds in memory. */
  onDeleted: () => void;
}) {
  const cloud = stores.cloud;
  const localData = useLocalData();
  const titleId = useId();
  const gate = useConnectionGate('deleteAllMyData');
  const inputId = useId();
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<readonly string[] | null>(null);
  const running = useRef(false);
  /**
   * The capacity block of a run is reported to the stores the app holds after the reset that
   * follows a deletion, because the reset replaces the capacity store with a new one.
   */
  const ranWith = useRef<ProtectedStores | null>(null);
  const [pendingCapacity, setPendingCapacity] = useState<'space' | 'service' | null>(null);
  useEffect(() => {
    if (pendingCapacity === null || stores === ranWith.current) return;
    capacityActions.report(stores.capacity, pendingCapacity, { deletion: true });
    setPendingCapacity(null);
  }, [stores, pendingCapacity]);

  if (!cloud) return null;
  const matches = typed.trim().toLowerCase() === DELETE_ALL_PHRASE;

  const run = async () => {
    if (running.current || !matches) return;
    running.current = true;
    setBusy(true);
    try {
      // Finish any push that is under way first, so nothing is sent again after the deletion.
      await stores.syncNow?.();
      // From here nothing is pushed or pulled until this run ends.
      stores.outbox?.pause();
      const report = await deleteAllMyData({
        files: cloud.userFiles,
        listWorldIds: cloud.listAllWorldIds,
        worlds: cloud.worlds,
        provenance: cloud.provenance,
      });
      const capacityKind = report.capacityKind ?? 'service';
      if (report.capacity) {
        capacityActions.report(stores.capacity, capacityKind, { deletion: true });
      }
      const summaryLines = [...deleteAllSummary(report)];
      const changedNow =
        report.worlds.deleted + report.events.deleted + report.backups.deleted > 0 ||
        report.objectsRemoved > 0;
      if (stores.deviceSync) {
        // The device holds copies and queued changes of the data that was just deleted. Whatever
        // the cloud answered, nothing queued may be sent again (design 5.5, R-19.6).
        const settled = await settleDeviceAfterDeletion(
          { complete: report.complete, changedNow },
          {
            clearQueue: async () => {
              await stores.outbox?.clearQueue();
            },
            purge: () => localData.purge(stores.userId),
          },
        );
        summaryLines.push(settled.line);
      }
      setLines(summaryLines);
      setAsking(false);
      setTyped('');
      const changed =
        report.worlds.deleted + report.events.deleted + report.backups.deleted > 0 ||
        report.objectsRemoved > 0;
      if (changed) {
        if (report.capacity) {
          ranWith.current = stores;
          setPendingCapacity(capacityKind);
        }
        onDeleted();
      }
    } catch {
      // The run stopped half way: what waits in the queue must not be sent after this.
      await stores.outbox?.clearQueue().catch(() => undefined);
      setLines([
        'Deleting stopped early. Some data may remain. Run Delete all my data again to retry.',
        ACCOUNT_UNAFFECTED,
      ]);
      setAsking(false);
    } finally {
      stores.outbox?.resume();
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby={titleId} className="space-y-2">
      <h3 id={titleId} className="font-semibold">
        Delete all my data
      </h3>
      <p className="text-sm text-fg-muted">
        Deletes your application data from the cloud. {ACCOUNT_UNAFFECTED}
      </p>
      <button
        type="button"
        className={secondaryButtonClass}
        disabled={busy || asking || gate.blocked}
        {...gate.describedBy}
        onClick={() => {
          setLines(null);
          setAsking(true);
        }}
      >
        Delete all my data
      </button>
      {gate.note}
      {asking ? (
        <div
          role="group"
          aria-label="Confirm Delete all my data"
          className="space-y-3 rounded-md border border-border p-3"
        >
          <p>{DELETE_ALL_INTRO}</p>
          <p>{ON_CHAIN_NOTICE}</p>
          <p>{stores.deviceSync ? DELETE_ALL_DEVICE_NOTE : DELETE_ALL_LOCAL_NOTE}</p>
          <p className="font-medium">{DELETE_ALL_ACCOUNT_NOTE}</p>
          <div className="space-y-1">
            <label htmlFor={inputId} className="block text-sm font-medium">
              Type &ldquo;{DELETE_ALL_PHRASE}&rdquo; to confirm
            </label>
            <input
              id={inputId}
              type="text"
              autoComplete="off"
              className="block w-full max-w-sm rounded-md border border-border bg-surface px-3 py-2 text-fg"
              value={typed}
              disabled={busy}
              onChange={(e) => {
                setTyped(e.target.value);
              }}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={secondaryButtonClass}
              disabled={busy || !matches || gate.blocked}
              {...gate.describedBy}
              aria-busy={busy}
              onClick={() => void run()}
            >
              {busy ? 'Deleting' : 'Confirm delete all my data'}
            </button>
            <button
              type="button"
              className={secondaryButtonClass}
              disabled={busy}
              onClick={() => {
                setAsking(false);
                setTyped('');
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      <div role="status" data-testid="delete-all-result">
        {lines ? lines.map((line, i) => <p key={`${String(i)}:${line}`}>{line}</p>) : null}
      </div>
    </section>
  );
}
