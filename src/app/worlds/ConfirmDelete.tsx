import { useState, type ReactNode } from 'react';
import { secondaryButtonClass } from '../public/FormField';

/**
 * A delete button that opens an inline confirmation before anything is deleted. `text` must carry
 * the account-unaffected sentence (`ACCOUNT_UNAFFECTED`), and, for provenance records, the
 * on-chain notice. `onConfirm` returns an error text, or `null` when the item was deleted.
 */
export function ConfirmDelete({
  subject,
  text,
  onConfirm,
}: {
  /** Names the item for screen readers, e.g. "scenario Offline: Plant A". */
  subject: string;
  text: ReactNode;
  onConfirm: () => Promise<string | null>;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const failure = await onConfirm();
      if (failure !== null) setError(failure);
      else setAsking(false);
    } catch {
      setError('The deletion failed. Nothing was changed. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {asking ? null : (
        <button
          type="button"
          className={secondaryButtonClass}
          aria-label={`Delete ${subject}`}
          onClick={() => {
            setError(null);
            setAsking(true);
          }}
        >
          Delete
        </button>
      )}
      {asking ? (
        <div
          role="group"
          aria-label={`Confirm deleting ${subject}`}
          className="space-y-2 rounded-md border border-border p-3"
        >
          <p className="text-sm">{text}</p>
          {error ? (
            <p role="alert" className="text-sm font-medium">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={secondaryButtonClass}
              disabled={busy}
              aria-busy={busy}
              onClick={() => void confirm()}
            >
              {busy ? 'Deleting' : `Confirm delete of ${subject}`}
            </button>
            <button
              type="button"
              className={secondaryButtonClass}
              disabled={busy}
              onClick={() => {
                setAsking(false);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
