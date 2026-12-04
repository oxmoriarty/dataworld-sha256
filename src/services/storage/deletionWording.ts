import { ADMIN_CONTACT } from '../support/adminContact';
import type { DeleteAllReport } from './deleteAllData';

/**
 * Fixed wording for every place that offers deleting application data (R-19.6, R-19.8 AC3).
 *
 * Application data (worlds, scenarios, reports, provenance records, kept files, backups) and the
 * authentication account are different things. Deleting data leaves the account alone, and every
 * deletion control and message says so. Only the administrator handles account removal (D2, 12.9).
 * `deletionWording.test.ts` fails on any text here that implies otherwise.
 */

/** The sentence that every deletion control and every deletion message carries. */
export const ACCOUNT_UNAFFECTED = 'Your account is unaffected. Only application data is deleted.';

/** Shown wherever deleting a provenance record is offered (R-19.6 AC4, R-8.9 AC6). */
export const ON_CHAIN_NOTICE =
  'Anchors already recorded on Base Sepolia are public and permanent. They stay on the chain, and deleting a record does not remove them.';

/** The phrase the user types to start "Delete all my data". */
export const DELETE_ALL_PHRASE = 'delete all my data';

export const DELETE_ALL_INTRO =
  'This deletes all of your application data from the cloud: every world with its scenarios, results, reports and layout, every provenance record, every kept original file, and every backup stored in your account. Stored files are removed first, then the database records. It cannot be undone.';

export const DELETE_ALL_LOCAL_NOTE =
  'Copies on this device are not changed. Use Clear local data for those. Backups and verification bundles you downloaded are not changed either.';

/** When worlds are kept on this device and synced, the copies are removed with the account data. */
export const DELETE_ALL_DEVICE_NOTE =
  'The copies of your worlds saved on this device are removed too, together with any changes still waiting to sync. Backups and verification bundles you downloaded are not changed.';

export const DELETE_ALL_ACCOUNT_NOTE =
  'Your account is unaffected: you stay registered and can sign in again. Removing the account itself is handled by the administrator (see Account removal below).';

export const ACCOUNT_REMOVAL_NOTICE =
  'Removing your account is handled by the administrator. Deleting your application data does not remove your account. Contact the administrator to have your account removed. Removing the account does not by itself remove Storage files, backups or bundles you hold, copies in browsers, or anchors on the chain.';

/** Account section: what to do and what happens next (design 12.9). Never offers an in-app control. */
export const ACCOUNT_REMOVAL_HOW_TO = `To ask for your account to be taken out of Supabase Authentication, first run Delete all my data, then contact ${ADMIN_CONTACT} and name the email address you registered with. The administrator then checks storage for files left under your account and confirms to you when it is done. Anchors on the chain, backups and bundles you hold, and copies in browsers stay. Use Clear local data in each browser you used.`;

export function deleteWorldText(name: string, withFiles: boolean): string {
  return `Delete “${name}”? This deletes the world, its saved scenarios, results, reports and its saved layout${withFiles ? ', and any original CSV files kept for it' : ''}.`;
}

export function deleteScenarioText(name: string): string {
  return `Delete the saved scenario “${name}”? Its stored results and the reports built from them are deleted with it. This cannot be undone. ${ACCOUNT_UNAFFECTED}`;
}

export const DELETE_REPORT_TEXT = `Delete this saved report? The scenario and its stored result are kept. This cannot be undone. ${ACCOUNT_UNAFFECTED}`;

export const DELETE_EVENT_TEXT = `Delete this provenance record? The record and its saved transactions and checks are deleted from your account. Export a verification bundle first if you may need to verify it later: without the salt an anchor of it can no longer be verified. This cannot be undone. ${ACCOUNT_UNAFFECTED} ${ON_CHAIN_NOTICE}`;

export const DELETE_BACKUP_TEXT = `Delete this backup from your account? The stored file and its record are removed. The world it was made from, and any copy you downloaded, are kept. This cannot be undone. ${ACCOUNT_UNAFFECTED}`;

export const DELETE_FILE_TEXT = `Delete this kept original file? The stored copy and its record are removed. The imported world is kept. This cannot be undone. ${ACCOUNT_UNAFFECTED}`;

const plural = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/**
 * The lines shown after "Delete all my data". Failures and left-over files are named, never
 * hidden. The last line always says the account is unaffected.
 */
export function deleteAllSummary(r: DeleteAllReport): readonly string[] {
  const lines: string[] = [
    r.complete
      ? 'All of your application data was deleted.'
      : 'Not everything could be deleted. What was deleted stays deleted. Run Delete all my data again to retry.',
    `Stored files removed: ${String(r.objectsRemoved)}. Worlds deleted: ${String(r.worlds.deleted)}. Provenance records deleted: ${String(r.events.deleted)}. Backup records deleted: ${String(r.backups.deleted)}.`,
  ];
  if (r.orphans.length > 0) {
    lines.push(
      r.capacity
        ? r.capacityKind === 'space'
          ? `${plural(r.orphans.length, 'stored file', 'stored files')} could not be removed because the cloud storage is full. The project administrator has to free space. They stay until you run Check stored files.`
          : `${plural(r.orphans.length, 'stored file', 'stored files')} could not be removed because the cloud service is restricted. The project administrator has to resolve it. They stay until you run Check stored files.`
        : `${plural(r.orphans.length, 'stored file', 'stored files')} could not be removed and stay in storage. Run Check stored files to clean them up.`,
    );
  } else if (r.capacity) {
    lines.push('The cloud service refused a removal. The project administrator has to resolve it.');
  }
  if (r.storageListingFailed) {
    lines.push(
      'Your stored files could not all be listed, so some may remain. Run Check stored files.',
    );
  }
  if (r.worlds.listingFailed) lines.push('Your worlds could not be listed, so none were deleted.');
  if (r.worlds.failed > 0) {
    lines.push(`${plural(r.worlds.failed, 'world', 'worlds')} could not be deleted.`);
  }
  if (r.backups.listingFailed) lines.push('Your backup records could not be listed.');
  if (r.backups.failed > 0) {
    lines.push(
      `${plural(r.backups.failed, 'backup record', 'backup records')} could not be deleted.`,
    );
  }
  if (r.events.listingFailed) lines.push('Your provenance records could not be listed.');
  if (r.events.failed + r.unidentifiedEvents > 0) {
    lines.push(
      `${plural(r.events.failed + r.unidentifiedEvents, 'provenance record', 'provenance records')} could not be deleted.`,
    );
  }
  lines.push(ON_CHAIN_NOTICE, ACCOUNT_UNAFFECTED);
  return lines;
}
