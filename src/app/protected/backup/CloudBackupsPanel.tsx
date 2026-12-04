import { useEffect, useId, useRef, useState } from 'react';
import { backupFilename, formatBytes } from '../../../services/backup';
import { DELETE_BACKUP_TEXT, ACCOUNT_UNAFFECTED } from '../../../services/storage/deletionWording';
import type { StoredFile } from '../../../services/storage/types';
import { capacityActions, useProtectedStores } from '../../../state';
import { useConnectionGate } from '../../connectivityOnly';
import { secondaryButtonClass } from '../../public/FormField';
import { downloadBytesFile } from '../../worlds/downloadFile';
import {
  CLOUD_BACKUPS_EMPTY,
  CLOUD_BACKUPS_LIST_FAILED,
  CLOUD_BACKUPS_NOTE,
  CLOUD_DELETE_CAPACITY,
  CLOUD_DELETE_FAILED,
  CLOUD_DOWNLOAD_FAILED,
  DELETED_WORLD_TEXT,
} from './wording';

interface Props {
  /** Changes when something else saved a backup, so the list is read again. */
  readonly refreshKey: number;
  /** Hands a verified backup file to the restore flow. */
  readonly onRestore: (bytes: Uint8Array) => void;
}

const when = (ms: number): string =>
  `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/**
 * "Backups in my account" (R-18.5 AC2): the user's own cloud backups, newest first, with download,
 * restore and delete. Download and restore hand over only bytes that matched the recorded size and
 * SHA-256. Delete removes the object first and then the record, and says the account is unaffected.
 * Every control needs a connection (R-16.4) and says so when it is off.
 */
export function CloudBackupsPanel({ refreshKey, onRestore }: Props) {
  const stores = useProtectedStores();
  const store = stores.cloud?.backups;
  const listGate = useConnectionGate('cloudBackupList');
  const downloadGate = useConnectionGate('cloudBackupDownload');
  const deleteGate = useConnectionGate('cloudBackupDelete');
  const titleId = useId();
  const [rows, setRows] = useState<readonly StoredFile[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!store) return;
    let live = true;
    void store.list().then((listed) => {
      if (!live) return;
      if (listed.ok) {
        setRows([...listed.value].reverse());
        setFailed(false);
      } else {
        setFailed(true);
        setRows((current) => current ?? []);
      }
    });
    return () => {
      live = false;
    };
  }, [store, refreshKey, reload]);
  const load = (): void => {
    setReload((n) => n + 1);
  };

  if (!store) return null;

  const fetchVerified = async (file: StoredFile) => {
    setBusy(true);
    setMessage(null);
    try {
      const got = await store.download(file.id);
      if (!alive.current) return null;
      if (!got.ok) {
        setMessage(CLOUD_DOWNLOAD_FAILED);
        return null;
      }
      return got.value;
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const download = async (file: StoredFile) => {
    const got = await fetchVerified(file);
    if (!got) return;
    const name = backupFilename(file.name, file.createdAt, got.gzip);
    downloadBytesFile(name, got.bytes, got.gzip ? 'application/gzip' : 'application/json');
    setMessage(`Downloaded ${name}.`);
  };

  const restore = async (file: StoredFile) => {
    const got = await fetchVerified(file);
    if (!got) return;
    setMessage('The backup was downloaded and checked. Review it under “Restore from a backup”.');
    onRestore(got.bytes);
  };

  const remove = async (file: StoredFile) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await store.remove(file.id);
      if (!alive.current) return;
      setAsking(null);
      if (r.ok) {
        setMessage(`The backup of “${file.name}” was deleted. ${ACCOUNT_UNAFFECTED}`);
        load();
        return;
      }
      if (r.error.capacity) {
        capacityActions.report(stores.capacity, r.error.capacityKind ?? 'service', {
          deletion: true,
        });
      }
      setMessage(
        `${r.error.capacity ? CLOUD_DELETE_CAPACITY : CLOUD_DELETE_FAILED} ${ACCOUNT_UNAFFECTED}`,
      );
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <div className="space-y-3" data-testid="cloud-backups">
      <p className="max-w-prose text-sm text-fg-muted" id={titleId}>
        {CLOUD_BACKUPS_NOTE}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={secondaryButtonClass}
          disabled={busy || listGate.blocked}
          {...listGate.describedBy}
          onClick={load}
        >
          Refresh cloud backups
        </button>
        {listGate.note}
      </div>
      {failed ? (
        <p role="alert" data-testid="cloud-backups-failed">
          {CLOUD_BACKUPS_LIST_FAILED}
        </p>
      ) : null}
      {rows === null ? (
        <p role="status">Loading your cloud backups</p>
      ) : rows.length === 0 ? (
        failed ? null : (
          <p className="text-sm text-fg-muted" data-testid="cloud-backups-empty">
            {CLOUD_BACKUPS_EMPTY}
          </p>
        )
      ) : (
        <>
          {downloadGate.note}
          {deleteGate.note}
          <ul className="space-y-3">
            {rows.map((file) => (
              <li key={file.id} className="space-y-2" data-testid="cloud-backup">
                <p>
                  <strong>{file.worldId === null ? DELETED_WORLD_TEXT : file.name}</strong>
                  {file.worldId === null ? ` (named “${file.name}” when saved)` : ''}
                  <span className="text-fg-muted">
                    {' '}
                    · {formatBytes(file.sizeBytes)}
                    {file.storagePath.endsWith('.gz') ? ' (compressed)' : ''} · saved{' '}
                    {when(file.createdAt)}
                  </span>
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    disabled={busy || downloadGate.blocked}
                    {...downloadGate.describedBy}
                    aria-label={`Download cloud backup of ${file.name}, saved ${when(file.createdAt)}`}
                    onClick={() => void download(file)}
                  >
                    Download
                  </button>
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    disabled={busy || downloadGate.blocked}
                    {...downloadGate.describedBy}
                    aria-label={`Restore from cloud backup of ${file.name}, saved ${when(file.createdAt)}`}
                    onClick={() => void restore(file)}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    disabled={busy || deleteGate.blocked}
                    {...deleteGate.describedBy}
                    aria-label={`Delete cloud backup of ${file.name}, saved ${when(file.createdAt)}`}
                    onClick={() => {
                      setAsking(file.id);
                    }}
                  >
                    Delete
                  </button>
                </div>
                {asking === file.id ? (
                  <div
                    role="group"
                    aria-label={`Confirm deleting the cloud backup of ${file.name}`}
                    className="space-y-2 rounded-md border border-border p-3"
                  >
                    <p className="text-sm">{DELETE_BACKUP_TEXT}</p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className={secondaryButtonClass}
                        disabled={busy || deleteGate.blocked}
                        {...deleteGate.describedBy}
                        onClick={() => void remove(file)}
                      >
                        Confirm delete of cloud backup
                      </button>
                      <button
                        type="button"
                        className={secondaryButtonClass}
                        disabled={busy}
                        onClick={() => {
                          setAsking(null);
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
      <div role="status">
        {message ? <p data-testid="cloud-backups-message">{message}</p> : null}
      </div>
    </div>
  );
}
