import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { gzipBytes } from '../../../adapters/backup/gzip';
import { sha256Bytes } from '../../../adapters/backup/sha256';
import { MAX_IMPORT_BYTES } from '../../../core/backup';
import {
  collectWorld,
  formatBytes,
  prepareBackup,
  recallCollected,
  rememberCollected,
  type CollectedWorld,
  type PrepareFailure,
  type PreparedBackup,
} from '../../../services/backup';
import { useProtectedStores, useStoreSelector, type WorldListItem } from '../../../state';
import { APP_VERSION } from '../../appVersion';
import { buttonClass, secondaryButtonClass } from '../../public/FormField';
import { downloadBytesFile } from '../../worlds/downloadFile';
import { LocationBadge, SyntheticLabel } from '../../worlds/LocationBadge';
import { SaveToAccount } from './SaveToAccount';
import {
  BACKUP_LIMIT_NOTE,
  BACKUP_SALT_WARNING,
  KIND_LABEL,
  OFFLINE_NOTE,
  PENDING_WORLD_TEXT,
  READ_FAILED,
  REASON_TEXT,
  RESTORE_RESTRICTION,
  SESSION_ONLY_NOTE,
  leftOutSummary,
  pendingSummary,
} from './wording';

type Load =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | {
      readonly status: 'ready';
      readonly collected: CollectedWorld;
      /** True when the cloud could not be reached and the data comes from this session's memory. */
      readonly fromMemory: boolean;
    };

const MAX_LISTED = 20;

function useCollected(item: WorldListItem, reload: number): Load {
  const stores = useProtectedStores();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const worldId = item.summary.id;
  const sessionOnly = item.location === 'sample' || item.location === 'session';
  useEffect(() => {
    let live = true;
    void collectWorld(stores.repositories, worldId, { sessionOnly, now: Date.now }).then(
      (result) => {
        if (!live) return;
        if (result.ok) {
          rememberCollected(stores, result.value);
          setLoad({ status: 'ready', collected: result.value, fromMemory: false });
          return;
        }
        const remembered =
          result.error.kind === 'unavailable' ? recallCollected(stores, worldId) : undefined;
        setLoad(
          remembered
            ? { status: 'ready', collected: remembered, fromMemory: true }
            : { status: 'error' },
        );
      },
      () => {
        if (live) setLoad({ status: 'error' });
      },
    );
    return () => {
      live = false;
    };
  }, [stores, worldId, sessionOnly, reload]);
  return load;
}

type Prepared =
  | { readonly status: 'working' }
  | { readonly status: 'failed'; readonly failure: PrepareFailure }
  | { readonly status: 'ready'; readonly backup: PreparedBackup };

interface PreparedFor {
  readonly collected: CollectedWorld;
  readonly drop: ReadonlySet<string>;
  readonly outcome: Exclude<Prepared, { status: 'working' }>;
}

function usePrepared(collected: CollectedWorld, drop: ReadonlySet<string>): Prepared {
  const [done, setDone] = useState<PreparedFor | null>(null);
  useEffect(() => {
    let live = true;
    void prepareBackup(
      collected,
      { sha256: sha256Bytes, gzip: gzipBytes, appVersion: APP_VERSION, now: Date.now },
      drop,
    ).then((result) => {
      if (!live) return;
      setDone({
        collected,
        drop,
        outcome: result.ok
          ? { status: 'ready', backup: result.value }
          : { status: 'failed', failure: result.error },
      });
    });
    return () => {
      live = false;
    };
  }, [collected, drop]);
  // A result for older inputs is never shown as the result for the current ones.
  return done?.collected === collected && done.drop === drop ? done.outcome : { status: 'working' };
}

function LeftOutList({ collected }: { collected: CollectedWorld }) {
  if (collected.leftOut.length === 0) return null;
  const shown = collected.leftOut.slice(0, MAX_LISTED);
  return (
    <div
      role="alert"
      data-testid="left-out"
      className="space-y-2 rounded-md border-2 border-fg p-3"
    >
      <p>{leftOutSummary(collected.leftOut.length)}</p>
      <ul className="list-disc pl-5 text-sm">
        {shown.map((r, i) => (
          <li key={`${r.kind}-${r.id ?? 'unknown'}-${String(i)}`}>
            {KIND_LABEL[r.kind]} {r.id ?? '(no readable id)'}: {REASON_TEXT[r.reason]}
          </li>
        ))}
      </ul>
      {collected.leftOut.length > shown.length ? (
        <p className="text-sm">and {String(collected.leftOut.length - shown.length)} more.</p>
      ) : null}
    </div>
  );
}

function PendingList({ backup }: { backup: PreparedBackup }) {
  if (backup.pendingEvents.length === 0) return null;
  const shown = backup.pendingEvents.slice(0, MAX_LISTED);
  return (
    <div
      role="note"
      data-testid="pending"
      className="space-y-2 rounded-md border border-border p-3"
    >
      <p>{pendingSummary(backup.pendingEvents.length)}</p>
      <ul className="list-disc pl-5 text-sm">
        {shown.map((e) => (
          <li key={e.id} className="break-all">
            {e.eventHash}: receipt pending
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReadyExport({
  item,
  collected,
  fromMemory,
  onReload,
  onSavedToAccount,
}: {
  item: WorldListItem;
  collected: CollectedWorld;
  fromMemory: boolean;
  onReload: () => void;
  onSavedToAccount: () => void;
}) {
  const [drop, setDrop] = useState<ReadonlySet<string>>(() => new Set());
  const [compress, setCompress] = useState(false);
  const warningId = useId();
  const prepared = usePrepared(collected, drop);
  const pendingWorld = PENDING_WORLD_TEXT[item.location];

  const download = useCallback(
    (backup: PreparedBackup) => {
      if (compress) {
        downloadBytesFile(`${backup.filename}.gz`, backup.gzipped, 'application/gzip');
      } else {
        downloadBytesFile(backup.filename, backup.plain, 'application/json');
      }
    },
    [compress],
  );

  return (
    <div className="space-y-3">
      {fromMemory ? (
        <p role="status" data-testid="from-memory">
          {OFFLINE_NOTE} Read at{' '}
          {new Date(collected.collectedAt).toISOString().slice(0, 19).replace('T', ' ')} UTC.
        </p>
      ) : null}
      {pendingWorld ? <p data-testid="world-pending">{pendingWorld}</p> : null}
      {item.location === 'sample' || item.location === 'session' ? (
        <p data-testid="session-only">{SESSION_ONLY_NOTE}</p>
      ) : null}
      <LeftOutList collected={collected} />
      {prepared.status === 'working' ? <p role="status">Preparing the file</p> : null}
      {prepared.status === 'failed' && prepared.failure.kind === 'out_of_range' ? (
        <div
          role="alert"
          data-testid="out-of-range"
          className="space-y-2 rounded-md border-2 border-fg p-3"
        >
          <p>
            The saved position of {String(prepared.failure.nodes.length)} node
            {prepared.failure.nodes.length === 1 ? ' is' : 's are'} outside the range a backup can
            hold:
          </p>
          <ul className="list-disc pl-5 text-sm">
            {prepared.failure.nodes.slice(0, MAX_LISTED).map((n) => (
              <li key={n} className="break-all">
                {n}
              </li>
            ))}
          </ul>
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => {
              if (prepared.failure.kind === 'out_of_range')
                setDrop(new Set(prepared.failure.nodes));
            }}
          >
            Export without those positions
          </button>
        </div>
      ) : null}
      {prepared.status === 'failed' && prepared.failure.kind === 'invalid' ? (
        <p role="alert" data-testid="export-invalid">
          This world cannot be written as a backup. Nothing was exported.
        </p>
      ) : null}
      {prepared.status === 'ready' ? (
        <>
          {prepared.backup.droppedPositions.length > 0 ? (
            <p role="note" data-testid="dropped-positions">
              {String(prepared.backup.droppedPositions.length)} saved node position
              {prepared.backup.droppedPositions.length === 1 ? ' is' : 's are'} not in this backup.
            </p>
          ) : null}
          <dl
            className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm"
            data-testid="counts"
          >
            <dt className="font-medium">Entities</dt>
            <dd>{prepared.backup.counts.entities}</dd>
            <dt className="font-medium">Relationships</dt>
            <dd>{prepared.backup.counts.relationships}</dd>
            <dt className="font-medium">Scenarios</dt>
            <dd>{prepared.backup.counts.scenarios}</dd>
            <dt className="font-medium">Saved results</dt>
            <dd>{prepared.backup.counts.results}</dd>
            <dt className="font-medium">Reports</dt>
            <dd>{prepared.backup.counts.reports}</dd>
            <dt className="font-medium">Provenance records</dt>
            <dd>{prepared.backup.counts.events}</dd>
            <dt className="font-medium">Transactions</dt>
            <dd>{prepared.backup.counts.transactions}</dd>
            <dt className="font-medium">Verification checks</dt>
            <dd>{prepared.backup.counts.checks}</dd>
            <dt className="font-medium">Saved layout positions</dt>
            <dd>{prepared.backup.counts.positions}</dd>
          </dl>
          <PendingList backup={prepared.backup} />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={compress}
              onChange={(e) => {
                setCompress(e.target.checked);
              }}
            />
            Compress the file (gzip)
          </label>
          <p data-testid="file-size">
            File size:{' '}
            <strong>
              {formatBytes(
                compress ? prepared.backup.gzipped.length : prepared.backup.plain.length,
              )}
            </strong>{' '}
            {compress
              ? `(${formatBytes(prepared.backup.plain.length)} before compression)`
              : `(${formatBytes(prepared.backup.gzipped.length)} compressed)`}
          </p>
          {prepared.backup.plain.length > MAX_IMPORT_BYTES ? (
            <p role="note" data-testid="too-large-to-restore">
              {RESTORE_RESTRICTION} You can still download it.
            </p>
          ) : null}
          <p id={warningId} role="note" data-testid="backup-salt-warning">
            <strong>Private data.</strong> {BACKUP_SALT_WARNING}
          </p>
          <p className="text-sm text-fg-muted">{BACKUP_LIMIT_NOTE}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClass}
              aria-describedby={warningId}
              onClick={() => {
                download(prepared.backup);
              }}
            >
              Download backup
            </button>
            <button type="button" className={secondaryButtonClass} onClick={onReload}>
              Read the world again
            </button>
          </div>
          <SaveToAccount
            worldId={item.summary.id}
            worldName={item.summary.name}
            location={item.location}
            backup={prepared.backup}
            compress={compress}
            onSaved={onSavedToAccount}
          />
        </>
      ) : null}
    </div>
  );
}

/** "Export a world": the world is read through the repositories wherever it lives (R-18.1). */
export function ExportPanel({ onSavedToAccount }: { onSavedToAccount?: () => void } = {}) {
  const stores = useProtectedStores();
  const worlds = useStoreSelector(stores.world, (s) => s.worlds);
  const activeId = useStoreSelector(stores.world, (s) => s.activeWorldId);
  const [chosen, setChosen] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const selectId = useId();
  const item = useMemo(() => {
    const id = chosen ?? activeId ?? worlds[0]?.summary.id ?? null;
    return worlds.find((w) => w.summary.id === id) ?? worlds[0];
  }, [worlds, chosen, activeId]);

  if (!item) {
    return (
      <p data-testid="no-world">No world to export. Import CSV files or load the sample first.</p>
    );
  }
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <label htmlFor={selectId} className="font-medium">
          World
        </label>
        <select
          id={selectId}
          className="block rounded-md border border-border bg-surface px-2 py-1"
          value={item.summary.id}
          onChange={(e) => {
            setChosen(e.target.value);
          }}
        >
          {worlds.map((w) => (
            <option key={w.summary.id} value={w.summary.id}>
              {w.summary.name}
            </option>
          ))}
        </select>
      </div>
      <p className="flex flex-wrap items-center gap-2">
        <LocationBadge location={item.location} />
        {item.summary.isSynthetic ? <SyntheticLabel /> : null}
      </p>
      <ExportBody
        key={item.summary.id}
        item={item}
        reload={reload}
        onReload={() => {
          setReload((n) => n + 1);
        }}
        onSavedToAccount={onSavedToAccount ?? noop}
      />
    </div>
  );
}

const noop = (): void => undefined;

function ExportBody({
  item,
  reload,
  onReload,
  onSavedToAccount,
}: {
  item: WorldListItem;
  reload: number;
  onReload: () => void;
  onSavedToAccount: () => void;
}) {
  const load = useCollected(item, reload);
  if (load.status === 'loading') return <p role="status">Reading the world</p>;
  if (load.status === 'error') {
    return (
      <p role="alert" data-testid="read-failed">
        {READ_FAILED}
      </p>
    );
  }
  return (
    <ReadyExport
      item={item}
      collected={load.collected}
      fromMemory={load.fromMemory}
      onReload={onReload}
      onSavedToAccount={onSavedToAccount}
    />
  );
}
