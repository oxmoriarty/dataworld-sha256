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
  'device-queued':
    'This world is saved on this device and has not reached your account yet. It is in the backup.',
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

/** R-18.4 AC4. Shown before and after a restore. */
export const RESTORE_NOTICE =
  'Restoring a backup does not restore anything on-chain. Verify each record against Base Sepolia.';

export const RESTORE_NEW_WORLD_NOTE =
  'Restore creates a new world with new ids. It never changes or replaces a world you already have. Restored transactions are marked as restored and not yet checked, and earlier checks are kept as history only.';

export const DATASET_MISMATCH_TEXT =
  'The entities and relationships in this file do not match the dataset hash recorded in it. The file may have been edited or damaged. The world is restored as the file holds it, and its dataset hash is recomputed.';

export function datasetMismatchEventsText(count: number): string {
  return count === 1
    ? '1 provenance record names a different dataset hash than the restored data. It is restored unchanged, but it describes the data before the edit, so it does not vouch for the restored data.'
    : `${String(count)} provenance records name a different dataset hash than the restored data. They are restored unchanged, but they describe the data before the edit, so they do not vouch for the restored data.`;
}

export function badEventsText(count: number): string {
  return count === 1
    ? '1 provenance record failed its integrity check (its hash is not the hash of its content) and will not be restored.'
    : `${String(count)} provenance records failed their integrity check (their hash is not the hash of their content) and will not be restored.`;
}

export function duplicateEventsText(count: number): string {
  return count === 1
    ? '1 provenance record already exists in your account (same hash) and will not be copied again.'
    : `${String(count)} provenance records already exist in your account (same hash) and will not be copied again.`;
}

export const SKIP_REASON_TEXT: Readonly<Record<'hash_mismatch' | 'already_in_account', string>> = {
  hash_mismatch: 'failed its integrity check, not restored',
  already_in_account: 'already in your account, not copied again',
};

export const RESTORE_STAGE_TEXT: Readonly<Record<string, string>> = {
  world: 'the world',
  scenarios: 'the scenarios',
  results: 'the saved results',
  reports: 'the reports',
  layout: 'the layout',
  events: 'the provenance records',
};

/**
 * Warning before exporting verification bundles. Same message as on a single record
 * (`provenance/wording.ts`), kept here so the Backup and Provenance views share no protected chunk
 * (the chunk check requires every protected chunk to be reached by its own dynamic import).
 */
export const BUNDLES_WARNING =
  'A bundle contains the private salt and the full payload of its record, including the entity keys and counts in it. Anyone who has the file can read them and check the record. Share it deliberately. It contains no account details, world id or names.';
