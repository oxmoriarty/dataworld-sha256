import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocalData } from '../auth/LocalDataContext';
import {
  BackupExportAction,
  BLOCKED_TEXT,
  CLEARED_TEXT,
  FOREIGN_UNLISTABLE_TEXT,
  hasPendingOperations,
  LocalDataWarnings,
  UnreachableConfirmation,
} from '../auth/LocalDataParts';
import { secondaryButtonClass } from '../public/FormField';
import {
  sessionUserId,
  useOptionalProtectedStores,
  useOptionalSessionStore,
  useResetProtectedStores,
} from '../../state';
import { ACCOUNT_UNAFFECTED } from '../../services/storage/deletionWording';
import { DeleteAllMyData } from './DeleteAllMyData';
import { KeptFiles } from './KeptFiles';
import { StoredFilesCheck } from './StoredFilesCheck';
import type {
  LocalDataStatus,
  PersistenceOutcome,
  PurgeResult,
  StorageInfo,
} from '../../services/localData';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit] ?? 'TB'}`;
}

function refusalText(result: Extract<PurgeResult, { ok: false }>): string {
  switch (result.reason) {
    case 'cloud_unreachable_unconfirmed':
      return 'The cloud is unreachable. Confirm that cached worlds cannot be downloaded again first.';
    case 'blocked':
      return BLOCKED_TEXT;
    case 'no_session':
      return 'You are not signed in.';
    case 'failed':
      return 'The data could not be removed.';
  }
}

/** Notice for databases of other accounts (R-16.7 AC3). No names, ids or counts are shown. */
function ForeignDataNotice({ userId }: { userId: string }) {
  const localData = useLocalData();
  const [present, setPresent] = useState(false);
  const [listable, setListable] = useState(true);
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(() => {
    void localData.hasForeignData(userId).then(setPresent, () => {
      setPresent(false);
    });
    void localData.canListOtherAccounts(userId).then(setListable, () => {
      setListable(false);
    });
  }, [localData, userId]);
  useEffect(refresh, [refresh]);

  const remove = async () => {
    const result = await localData.deleteForeignData(userId);
    setAsking(false);
    setMessage(
      result.ok
        ? `The stored data of the other account was removed from this device. ${ACCOUNT_UNAFFECTED}`
        : refusalText(result),
    );
    refresh();
  };

  return (
    <>
      {present ? (
        <div role="note" className="space-y-2">
          <p>Data from another account is stored on this device.</p>
          {asking ? (
            <div role="group" aria-label="Confirm deleting data from another account">
              <p className="text-sm">
                Delete it from this device? This cannot be undone. {ACCOUNT_UNAFFECTED}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => void remove()}
                >
                  Confirm delete of the other account data
                </button>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => {
                    setAsking(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => {
                setAsking(true);
              }}
            >
              Delete data from another account
            </button>
          )}
        </div>
      ) : null}
      {listable ? null : <p role="note">{FOREIGN_UNLISTABLE_TEXT}</p>}
      <div role="status">{message ? <p>{message}</p> : null}</div>
    </>
  );
}

function ClearLocalData({ userId }: { userId: string }) {
  const localData = useLocalData();
  const resetStores = useResetProtectedStores();
  const session = useOptionalSessionStore();
  const deviceSync = useOptionalProtectedStores()?.deviceSync === true;
  const titleId = useId();
  const [status, setStatus] = useState<LocalDataStatus | null>(null);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /** A clear is queued behind another tab. It ends when that tab lets go. */
  const [waiting, setWaiting] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const begin = async () => {
    setMessage(null);
    setUnderstood(false);
    try {
      setStatus(await localData.inspect(userId));
    } catch {
      setMessage('The local data could not be checked.');
    }
  };

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await localData.purge(userId, { confirmCloudUnreachable: understood });
      if (result.ok) {
        resetStores();
        setStatus(null);
        setMessage(CLEARED_TEXT);
      } else {
        setMessage(refusalText(result));
        if (result.reason === 'blocked' && result.completion) {
          // Not cleared yet and not a failure: say so now, and again when it ends.
          setStatus(null);
          setWaiting(true);
          void result.completion.then((final) => {
            // Act only if this panel is still shown for the user who started the clear.
            const sameUser = session !== null && sessionUserId(session.getState()) === userId;
            if (!mounted.current || !sameUser) return;
            if (final.ok) resetStores();
            setWaiting(false);
            setMessage(final.ok ? CLEARED_TEXT : refusalText(final));
          });
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const pending = status !== null && hasPendingOperations(status);
  const unreachable = status?.cloudUnreachable === true;
  return (
    <div className="space-y-2">
      <button
        type="button"
        className={secondaryButtonClass}
        disabled={busy || waiting || status !== null}
        onClick={() => void begin()}
      >
        Clear local data
      </button>
      {status ? (
        <div
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          className="space-y-3 rounded-md border border-border p-3"
        >
          <h3 id={titleId} className="font-semibold">
            Clear local data
          </h3>
          <p>
            This removes the data stored on this device for your account, including local drafts. It
            does not change your cloud data. {ACCOUNT_UNAFFECTED}
            {deviceSync
              ? ' Worlds in your account come back the next time you sync. Changes that have not synced yet are removed from this device.'
              : ''}
          </p>
          <LocalDataWarnings status={status} />
          {unreachable ? (
            <UnreachableConfirmation checked={understood} onChange={setUnderstood} />
          ) : null}
          <div className="flex flex-wrap items-start gap-2">
            {pending || unreachable ? (
              <BackupExportAction
                capability={localData.backupExport}
                buttonClass={secondaryButtonClass}
              />
            ) : null}
            <button
              type="button"
              className={secondaryButtonClass}
              disabled={busy || (unreachable && !understood)}
              onClick={() => void confirm()}
            >
              {pending ? 'Clear anyway' : 'Confirm clear local data'}
            </button>
            <button
              type="button"
              className={secondaryButtonClass}
              disabled={busy}
              onClick={() => {
                setStatus(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      <div role="status">{message ? <p className="font-medium">{message}</p> : null}</div>
    </div>
  );
}

function StorageSection() {
  const localData = useLocalData();
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [outcome, setOutcome] = useState<PersistenceOutcome | null>(null);

  const refresh = useCallback(() => {
    void localData.storageInfo().then(setInfo, () => {
      setInfo(null);
    });
  }, [localData]);
  useEffect(refresh, [refresh]);

  const requestPersistence = async () => {
    const result = await localData.requestPersistence();
    setOutcome(result);
    refresh();
  };

  const persisted = info?.persisted === true || outcome === 'granted';
  return (
    <div className="space-y-2">
      <p>
        Storage in use:{' '}
        <span data-testid="storage-usage">
          {info?.usage != null
            ? `${formatBytes(info.usage)}${info.quota != null ? ` of ${formatBytes(info.quota)}` : ''}`
            : 'not reported by this browser'}
        </span>
      </p>
      <p>
        Persistent storage:{' '}
        <span data-testid="storage-persisted">{persisted ? 'granted' : 'not granted'}</span>
      </p>
      {persisted ? null : (
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => void requestPersistence()}
        >
          Ask the browser to keep this data
        </button>
      )}
      <div role="status">
        {outcome === 'granted' ? <p>The browser agreed to keep this data.</p> : null}
        {outcome === 'denied' ? (
          <p>
            The browser did not grant persistent storage. It may remove the data stored on this
            device, including changes that have not synced yet.
          </p>
        ) : null}
        {outcome === 'unsupported' ? <p>This browser does not offer persistent storage.</p> : null}
      </div>
    </div>
  );
}

/** "Data and Storage": device cache, stored files, and deletion of application data. */
export function DataAndStoragePanel() {
  const session = useOptionalSessionStore();
  const stores = useOptionalProtectedStores();
  const resetStores = useResetProtectedStores();
  const cloud = stores?.cloud ?? null;
  const userId = session ? sessionUserId(session.getState()) : null;
  return (
    <div className="space-y-4">
      <p className="text-fg-muted">
        This device keeps a cache of your data in the browser. The cache is unencrypted browser
        storage, readable by anyone who can use this browser profile or device. It is not a backup
        of your data, and the browser may remove it.
      </p>
      <StorageSection />
      {cloud ? <StoredFilesCheck checker={cloud.storedFiles} /> : null}
      {stores && cloud ? (
        <>
          <KeptFiles stores={stores} />
          <DeleteAllMyData stores={stores} onDeleted={resetStores} />
        </>
      ) : null}
      {userId !== null ? (
        <>
          <ClearLocalData userId={userId} />
          <ForeignDataNotice userId={userId} />
        </>
      ) : null}
    </div>
  );
}
