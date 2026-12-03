import type { LeftOutKind, LeftOutReason } from '../../../services/backup';

export const BACKUP_SALT_WARNING =
  'This file contains the private salts and full payloads of your provenance records, together with all the data of the world. Anyone who has the file can read them and check the records. Keep it somewhere private and share it deliberately.';

export const BACKUP_LIMIT_NOTE =
  'A backup is for recovering your data and for moving it to another browser. The checksum inside it detects damage. It does not prove who made the file.';

export const KIND_LABEL: Readonly<Record<LeftOutKind, string>> = {
  scenario_result: 'Scenario result',
  report: 'Report',
  provenance_event: 'Provenance record',
};

export const REASON_TEXT: Readonly<Record<LeftOutReason, string>> = {
  hash_mismatch: 'failed its integrity check',
  invalid_record: 'could not be read',
  result_left_out: 'belongs to a scenario result that was left out',
};

export function leftOutSummary(count: number): string {
  return count === 1
    ? '1 record was left out of this backup because it could not be read or failed a check. It is not included as a valid record.'
    : `${String(count)} records were left out of this backup because they could not be read or failed a check. They are not included as valid records.`;
}

export function pendingSummary(count: number): string {
  return count === 1
    ? '1 provenance record has a transaction that is still waiting for a receipt. It is in the backup with that state.'
    : `${String(count)} provenance records have a transaction that is still waiting for a receipt. They are in the backup with that state.`;
}

export const PENDING_WORLD_TEXT: Readonly<Partial<Record<string, string>>> = {
  'cloud-pending':
    'This world has changes that are not saved to your account yet. They are in the backup.',
  'local-draft': 'This world is a local draft. It is in the backup but not in your account.',
};

export const OFFLINE_NOTE =
  'The cloud could not be reached, so this backup uses the data last read in this session.';

export const READ_FAILED =
  'Could not read all the data of this world, so no backup was made. Nothing is left out silently. Try again when the connection is back.';

export const SESSION_ONLY_NOTE =
  'This world is kept in this session only. The backup is the only copy that will outlive it.';

export const RESTORE_RESTRICTION =
  'A backup larger than 50 MiB as plain text cannot be restored in this app.';
