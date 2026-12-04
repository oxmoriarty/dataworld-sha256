import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { StoredFile } from '../../services/storage/types';
import { ACCOUNT_UNAFFECTED, DELETE_FILE_TEXT } from '../../services/storage/deletionWording';
import { capacityActions, useStoreSelector, type ProtectedStores } from '../../state';
import { useConnectionGate } from '../connectivityOnly';
import { secondaryButtonClass } from '../public/FormField';

interface Row {
  readonly worldName: string;
  readonly file: StoredFile;
}

/**
 * The original CSV files kept for the user's worlds, each with a delete control (R-19.6 AC1). A
 * deletion removes the object first, then the record (design 5.11). It never touches the account.
 */
export function KeptFiles({ stores }: { stores: ProtectedStores }) {
  const cloud = stores.cloud;
  const gate = useConnectionGate('keptFiles');
  const titleId = useId();
  const worlds = useStoreSelector(stores.world, (s) => s.worlds);
  const [rows, setRows] = useState<readonly Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!cloud) return;
    const out: Row[] = [];
    let anyFailed = false;
    for (const w of worlds) {
      if (w.location !== 'cloud-synced' && w.location !== 'cloud-pending') continue;
      const listed = await cloud.sourceFiles.list(w.summary.id);
      if (!listed.ok) {
        anyFailed = true;
        continue;
      }
      for (const file of listed.value) out.push({ worldName: w.summary.name, file });
    }
    if (!alive.current) return;
    setRows(out);
    setFailed(anyFailed);
  }, [cloud, worlds]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!cloud) return null;

  const remove = async (file: StoredFile) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await cloud.sourceFiles.remove(file.id);
      if (!alive.current) return;
      setAsking(null);
      if (r.ok) {
        setMessage(`“${file.name}” was deleted. ${ACCOUNT_UNAFFECTED}`);
        await load();
      } else {
        if (r.error.capacity) {
          capacityActions.report(stores.capacity, r.error.capacityKind ?? 'service', {
            deletion: true,
          });
        }
        setMessage(
          r.error.capacity
            ? `“${file.name}” was not deleted because the cloud service refused it as full or restricted. The project administrator has to resolve it. ${ACCOUNT_UNAFFECTED}`
            : `“${file.name}” was not deleted. Nothing was changed. Try again. ${ACCOUNT_UNAFFECTED}`,
        );
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <section aria-labelledby={titleId} className="space-y-2" data-testid="kept-files">
      <h3 id={titleId} className="font-semibold">
        Kept original files
      </h3>
      {failed ? <p role="alert">Some kept files could not be listed.</p> : null}
      {rows === null ? (
        <p role="status">Loading kept files</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-fg-muted">No original files are kept for your worlds.</p>
      ) : (
        <>
          {gate.note}
          <ul className="space-y-2">
            {rows.map(({ worldName, file }) => (
              <li key={file.id} className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    {file.name} <span className="text-fg-muted">({worldName})</span>
                  </span>
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    disabled={busy || gate.blocked}
                    {...gate.describedBy}
                    aria-label={`Delete kept file ${file.name}`}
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
                    aria-label={`Confirm deleting ${file.name}`}
                    className="space-y-2 rounded-md border border-border p-3"
                  >
                    <p className="text-sm">{DELETE_FILE_TEXT}</p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className={secondaryButtonClass}
                        disabled={busy || gate.blocked}
                        {...gate.describedBy}
                        onClick={() => void remove(file)}
                      >
                        Confirm delete of {file.name}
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
      <div role="status">{message ? <p>{message}</p> : null}</div>
    </section>
  );
}
