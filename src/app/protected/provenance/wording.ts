import type { EventType } from '../../../core/events';
import type { ProvenanceStorage } from '../../../state';

export const TYPE_LABEL: Readonly<Record<EventType, string>> = {
  scenario_report: 'Scenario report',
  entity_state_change: 'Entity state change',
  dataset_snapshot: 'Dataset snapshot',
};

export const SALT_WARNING =
  'The salt is a private random value inside this record. It is what lets anyone who holds the verification bundle check the record, so keep it private until you decide to share it. If this record and every export of it are gone, an anchor of it can no longer be verified.';

export const BUNDLE_WARNING =
  'The bundle contains the private salt and the full payload of this record, including the entity keys and counts in it. Anyone who has the file can read them and check the record. Share it deliberately. It contains no account details, world id or names.';

/**
 * Where a record was saved. "Saved to your account" is used only when the cloud confirmed it:
 * a record saved on this device and queued says so until the queue has been sent.
 */
export const SAVED_TEXT: Readonly<Record<ProvenanceStorage, string>> = {
  cloud: 'Saved to your account.',
  'device-sync': 'Saved on this device, will sync to your account.',
  device: 'Saved on this device. It is not in your account or the cloud.',
  session:
    'Kept for this session only. It is not saved anywhere and disappears when you sign out or reload.',
};

export const STORAGE_NOTE: Readonly<Record<ProvenanceStorage, string>> = {
  cloud: 'Records are saved to your account.',
  'device-sync':
    'Records are saved on this device first and sent to your account when you are online.',
  device: 'Records are saved on this device only, not in your account or the cloud.',
  session: 'Records are kept for this session only and disappear when you sign out or reload.',
};

/** Warning for records that failed the hash check on load (owner decision 16.6). They are not shown. */
export function failedRecordsText(count: number): string {
  return count === 1
    ? '1 record failed its integrity check.'
    : `${String(count)} records failed their integrity check.`;
}

/** Warning for records that could not be decoded on load (owner decision 16.11). They are not shown. */
export function unreadableRecordsText(count: number): string {
  return count === 1
    ? '1 record could not be read.'
    : `${String(count)} records could not be read.`;
}

/** A restored transaction whose receipt this app has not read yet (R-18.4 AC2). */
export const RESTORED_PENDING_TEXT = 'Restored from a backup, not yet checked';

/** A restored transaction whose receipt was read by this app after the restore. */
export const RESTORED_SETTLED_TEXT = 'Restored from a backup, receipt read here';
