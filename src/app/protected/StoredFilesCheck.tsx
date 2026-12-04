import { useId, useRef, useState } from 'react';
import { useConnectionGate } from '../connectivityOnly';
import {
  GRACE_PERIOD_MS,
  type CheckReport,
  type CleanupResult,
  type Finding,
  type StoredFilesChecker,
} from '../../services/storage/reconciliation';
import { secondaryButtonClass } from '../public/FormField';

const FINDING_TEXT: Record<Finding['kind'], string> = {
  reserved_without_object:
    'An upload was started but never finished, and no file was stored. The unfinished record will be removed.',
  reserved_with_object:
    'A file was stored, but its record was not marked finished. The record will be marked finished.',
  object_without_row:
    'A stored file has no record in your account (older than one hour). The file will be deleted from storage.',
  uploaded_missing_object:
    'A record says a file is stored, but the file is missing. The record will be removed.',
};

const STORE_TEXT = { source_csv: 'Original CSV', backup: 'Backup' } as const;

function lastSegment(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function summarize(results: readonly CleanupResult[]): string {
  const n = (s: CleanupResult['status']) => results.filter((r) => r.status === s).length;
  return `Cleaned up ${String(n('done'))}, skipped ${String(n('skipped'))} (changed since the check, or too recent), failed ${String(n('failed'))}.`;
}

/**
 * "Check stored files" (R-15.5 AC3 to AC6). The user starts it, sees the findings, and nothing
 * changes until the user selects findings and confirms. It runs on demand only.
 */
export function StoredFilesCheck({
  checker,
  now = () => Date.now(),
}: {
  checker: StoredFilesChecker;
  now?: () => number;
}) {
  const titleId = useId();
  const gate = useConnectionGate('checkStoredFiles');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<CheckReport | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const running = useRef(false);

  const start = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage(null);
    setConfirming(false);
    setReport(null);
    setSelected(new Set());
    try {
      const result = await checker.check({ now: now() });
      if (result.ok) setReport(result.value);
      else
        setMessage('The stored files could not be checked. Nothing was changed. Try again later.');
    } catch {
      setMessage('The stored files could not be checked. Nothing was changed. Try again later.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const cleanUp = async () => {
    if (running.current || !report) return;
    running.current = true;
    setBusy(true);
    setConfirming(false);
    const chosen = report.findings.filter((f) => selected.has(f.id));
    try {
      const results = await checker.cleanUp(chosen, {
        now: now(),
        confirmed: true,
        onProgress: (done, total) => {
          setProgress(`${String(done)} of ${String(total)}`);
        },
      });
      setMessage(summarize(results));
      setReport(null);
      setSelected(new Set());
    } catch {
      setMessage('The clean-up stopped early. Run the check again to see what is left.');
    } finally {
      running.current = false;
      setProgress(null);
      setBusy(false);
    }
  };

  const toggle = (id: string) => {
    setConfirming(false);
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <section aria-labelledby={titleId} className="space-y-2">
      <h3 id={titleId} className="font-semibold">
        Stored files
      </h3>
      <p className="text-sm text-fg-muted">
        Files you chose to keep in your account are stored in the cloud with a record for each. This
        check compares the records with the files, only inside your own storage. It is not
        automatic: it runs when you start it, and it changes nothing until you confirm. If the
        project&rsquo;s storage is full, deletions can be refused until the project administrator
        frees space.
      </p>
      <button
        type="button"
        className={secondaryButtonClass}
        disabled={busy || gate.blocked}
        aria-busy={busy}
        {...gate.describedBy}
        onClick={() => void start()}
      >
        Check stored files
      </button>
      {gate.note}
      {report ? (
        <div className="space-y-2">
          <p role="status">
            Checked {String(report.rowsChecked)} records and {String(report.objectsChecked)} files.
            {report.findings.length === 0
              ? ' No problems found.'
              : ` ${String(report.findings.length)} to review.`}
            {report.withinGrace > 0
              ? ` ${String(report.withinGrace)} left alone because they are less than ${String(GRACE_PERIOD_MS / 3_600_000)} hour old.`
              : ''}
          </p>
          {report.findings.length > 0 ? (
            <fieldset className="space-y-2">
              <legend className="sr-only">Findings to clean up</legend>
              <ul className="space-y-2">
                {report.findings.map((f) => (
                  <li key={f.id}>
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={selected.has(f.id)}
                        onChange={() => {
                          toggle(f.id);
                        }}
                      />
                      <span>
                        <span className="font-medium">
                          {STORE_TEXT[f.store]} {lastSegment(f.path)}
                        </span>
                        <span className="block text-sm text-fg-muted">{FINDING_TEXT[f.kind]}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => {
                    setConfirming(false);
                    setSelected(new Set(report.findings.map((f) => f.id)));
                  }}
                >
                  Select all
                </button>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  disabled={busy || gate.blocked || selected.size === 0}
                  {...gate.describedBy}
                  onClick={() => {
                    setConfirming(true);
                  }}
                >
                  Clean up selected
                </button>
              </div>
            </fieldset>
          ) : null}
          {confirming ? (
            <div
              role="group"
              aria-label="Confirm clean up"
              className="space-y-2 rounded-md border border-border p-3"
            >
              <p>
                Clean up {String(selected.size)} selected item{selected.size === 1 ? '' : 's'}?
                Files and records removed this way cannot be restored.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={secondaryButtonClass}
                  disabled={busy || gate.blocked}
                  {...gate.describedBy}
                  onClick={() => void cleanUp()}
                >
                  Confirm clean up
                </button>
                <button
                  type="button"
                  className={secondaryButtonClass}
                  onClick={() => {
                    setConfirming(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
          {report.ignored > 0 ? (
            <p className="text-sm text-fg-muted">
              {String(report.ignored)} entries in your storage were not recognised and were left
              alone.
            </p>
          ) : null}
        </div>
      ) : null}
      <div role="status">
        {progress ? <p>Cleaning up: {progress}</p> : null}
        {message ? <p className="font-medium">{message}</p> : null}
      </div>
    </section>
  );
}
