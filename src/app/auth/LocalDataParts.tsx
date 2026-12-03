import { useId } from 'react';
import { Link } from '../router/Link';
import type { BackupExportCapability, LocalDataStatus } from '../../services/localData';

export const CLOUD_UNREACHABLE_TEXT =
  'Cloud unavailable. Cached worlds cannot be downloaded again until the cloud returns.';

export const OUTBOX_TEXT =
  'This device holds changes that are not synced to the cloud yet. Removing local data discards them.';

/** Another tab holds the database. The browser keeps the delete queued and finishes it later. */
export const BLOCKED_TEXT =
  'Another tab is still using this data. It will be cleared when that tab closes.';

export const CLEARED_TEXT =
  'Local data on this device was cleared. Your cloud data was not changed. Your account is unaffected.';

/** This browser has no way to list databases (`indexedDB.databases()`), so other accounts are unknown. */
export const FOREIGN_UNLISTABLE_TEXT =
  'This browser cannot list the local data of other accounts on this device, so none is shown here. Clear local data removes only this account’s data.';

export function hasPendingOperations(status: LocalDataStatus): boolean {
  return status.pendingOperations === null || status.pendingOperations > 0;
}

/**
 * "Export backup". The backup builder arrives with P18, so until `capability.available` the
 * action is shown disabled and the reason stays visible next to it (not only in a tooltip).
 */
export function BackupExportAction({
  capability,
  buttonClass,
}: {
  capability: BackupExportCapability;
  buttonClass: string;
}) {
  const reasonId = useId();
  return (
    <div className="space-y-1">
      <button
        type="button"
        className={buttonClass}
        disabled={!capability.available}
        aria-describedby={capability.available ? undefined : reasonId}
        onClick={() => {
          if (capability.available) void capability.run();
        }}
      >
        Export backup
      </button>
      {capability.available ? null : (
        <p id={reasonId} className="text-sm">
          {capability.reason} See <Link to="/app/backup">Backup &amp; Data</Link>.
        </p>
      )}
    </div>
  );
}

/** The statements the user must see before local data is removed. */
export function LocalDataWarnings({ status }: { status: LocalDataStatus }) {
  return (
    <>
      {status.cloudUnreachable ? <p role="note">{CLOUD_UNREACHABLE_TEXT}</p> : null}
      {hasPendingOperations(status) ? <p role="note">{OUTBOX_TEXT}</p> : null}
    </>
  );
}

export function UnreachableConfirmation({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span>
        I understand that cached worlds cannot be downloaded again until the cloud returns.
      </span>
    </label>
  );
}
