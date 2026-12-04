import { useId, useRef, useState } from 'react';
import { formatBytes, type PreparedBackup } from '../../../services/backup';
import { MAX_CLOUD_BACKUP_BYTES } from '../../../services/storage/types';
import { useProtectedStores } from '../../../state';
import type { WorldLocation } from '../../../state';
import { useConnectionGate } from '../../connectivityOnly';
import { secondaryButtonClass } from '../../public/FormField';
import {
  NOT_IN_ACCOUNT_TEXT,
  SAVE_CAPACITY_TEXT,
  SAVE_FAILED_CLEANED,
  SAVE_FAILED_NOT_CLEANED,
  SAVE_TO_ACCOUNT_LABEL,
  SAVE_TO_ACCOUNT_NOTE,
  SAVE_UNMARKED,
  SAVING_TO_ACCOUNT_TEXT,
  savedToAccountText,
  tooLargeForCloudText,
} from './wording';

const NAME_MAX = 120;

interface Props {
  readonly worldId: string;
  readonly worldName: string;
  readonly location: WorldLocation;
  readonly backup: PreparedBackup;
  /** The file the user would download: gzip when the box is ticked. */
  readonly compress: boolean;
  readonly onSaved: () => void;
}

type Outcome =
  | { readonly status: 'saving' }
  | { readonly status: 'saved'; readonly text: string }
  | { readonly status: 'failed'; readonly text: string };

/**
 * "Save backup to my account" (R-18.5). Reserve, upload, mark uploaded, with the compensating
 * delete if the upload fails (design 4.4, 5.11). The upload needs a connection, so the button is
 * gated (R-16.4) and nothing is queued. A file over the bucket maximum is refused here with the
 * reason and stays downloadable with the other button.
 */
export function SaveToAccount({ worldId, worldName, location, backup, compress, onSaved }: Props) {
  const store = useProtectedStores().cloud?.backups;
  const gate = useConnectionGate('saveCloudBackup');
  const [done, setDone] = useState<{ backup: PreparedBackup; outcome: Outcome } | null>(null);
  const noteId = useId();
  const busy = useRef(false);
  if (!store) return null;

  const bytes = compress ? backup.gzipped : backup.plain;
  const inAccount = location === 'cloud-synced' || location === 'cloud-pending';
  const tooLarge = bytes.length > MAX_CLOUD_BACKUP_BYTES;
  const compressedFits =
    !compress && tooLarge && backup.gzipped.length <= MAX_CLOUD_BACKUP_BYTES
      ? formatBytes(backup.gzipped.length)
      : null;
  const outcome = done?.backup === backup ? done.outcome : null;
  const refusal = !inAccount
    ? NOT_IN_ACCOUNT_TEXT
    : tooLarge
      ? tooLargeForCloudText(
          formatBytes(bytes.length),
          formatBytes(MAX_CLOUD_BACKUP_BYTES),
          compressedFits,
        )
      : null;

  const describedBy =
    [gate.noteId, refusal === null ? null : `${noteId}-refusal`]
      .filter((x) => x !== null)
      .join(' ') || undefined;

  const save = async () => {
    if (busy.current || refusal !== null) return;
    busy.current = true;
    const name = worldName.slice(0, NAME_MAX);
    setDone({ backup, outcome: { status: 'saving' } });
    try {
      const r = await store.save({ worldId, worldName: name, bytes, gzip: compress });
      let next: Outcome;
      switch (r.status) {
        case 'stored':
          next = { status: 'saved', text: savedToAccountText(name, formatBytes(bytes.length)) };
          onSaved();
          break;
        case 'too_large':
          next = {
            status: 'failed',
            text: tooLargeForCloudText(formatBytes(r.sizeBytes), formatBytes(r.maxBytes), null),
          };
          break;
        case 'unmarked':
          next = { status: 'failed', text: SAVE_UNMARKED };
          onSaved();
          break;
        case 'failed':
          next = {
            status: 'failed',
            text: r.failure.tooLarge
              ? tooLargeForCloudText(
                  formatBytes(bytes.length),
                  formatBytes(MAX_CLOUD_BACKUP_BYTES),
                  null,
                )
              : r.failure.capacity
                ? SAVE_CAPACITY_TEXT
                : r.cleaned
                  ? SAVE_FAILED_CLEANED
                  : SAVE_FAILED_NOT_CLEANED,
          };
          break;
      }
      setDone({ backup, outcome: next });
    } finally {
      busy.current = false;
    }
  };

  return (
    <div className="space-y-2" data-testid="save-to-account">
      <p className="max-w-prose text-sm text-fg-muted" id={noteId}>
        {SAVE_TO_ACCOUNT_NOTE}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={secondaryButtonClass}
          disabled={gate.blocked || outcome?.status === 'saving' || refusal !== null}
          aria-describedby={describedBy}
          onClick={() => void save()}
        >
          {SAVE_TO_ACCOUNT_LABEL}
        </button>
        {gate.note}
      </div>
      {refusal !== null ? (
        <p role="note" id={`${noteId}-refusal`} data-testid="cloud-save-refused">
          {refusal}
        </p>
      ) : null}
      {outcome?.status === 'saving' ? <p role="status">{SAVING_TO_ACCOUNT_TEXT}</p> : null}
      {outcome?.status === 'saved' ? (
        <p role="status" data-testid="cloud-save-done">
          {outcome.text}
        </p>
      ) : null}
      {outcome?.status === 'failed' ? (
        <p role="alert" data-testid="cloud-save-failed">
          {outcome.text}
        </p>
      ) : null}
    </div>
  );
}
