/**
 * Plain wording for an operation that needs the user (design 5.5, R-17.5). The reason codes are
 * fixed strings written by the runner and the handlers; none carries server text or user data.
 */
import type { OperationIssue } from './resolution';

const REASONS: Readonly<Record<string, string>> = {
  permission_denied: 'Your account refused this change.',
  request_too_large:
    'The service refused this change as too large, even when it was sent in small pieces.',
  invalid_data: 'The service did not accept the data of this change.',
  data_integrity:
    'The saved copy and the account hold different content under the same id. Nothing was overwritten.',
  local_data_missing: 'The data this change needs is no longer on this device.',
  layout_changed_elsewhere:
    'Layout changed elsewhere. Reload to merge: Retry (or Sync now) loads the newest layout and puts your moves on top of it.',
  already_exists:
    'Something with the same id but different content already exists in your account.',
  internal: 'Something unexpected stopped this change on this device.',
  unknown: 'Something unexpected stopped this change.',
  capacity:
    'The shared cloud storage is full or restricted. It is tried again every 15 minutes, or when you press Retry.',
  bad_payload: 'This saved change is damaged and was set aside. It is not sent.',
  unknown_kind: 'This saved change is not understood by this version of the app and was set aside.',
  user_mismatch: 'This saved change belongs to another account and was set aside. It is not sent.',
  unsupported_operation: 'This change cannot be sent by this version of the app.',
};

/** One sentence for the reason of an issue. */
export function issueReason(
  issue: Pick<OperationIssue, 'reason' | 'blockReason' | 'state'>,
): string {
  if (issue.blockReason === 'capacity') return REASONS.capacity ?? '';
  const reason = issue.reason ?? '';
  if (reason.startsWith('not_found_')) {
    return 'The record this change belongs to is no longer in your account.';
  }
  return REASONS[reason] ?? 'This change could not be sent.';
}

/** Whether the issue is one that `OperationIssues` handles. Conflicts and deleted worlds have their own dialogs. */
export function isGenericIssue(issue: Pick<OperationIssue, 'blockReason'>): boolean {
  return issue.blockReason !== 'deleted_in_cloud' && issue.blockReason !== 'revision_conflict';
}

/** The text of the confirmation: it names what is lost (R-17.5 AC3). */
export function discardIssueText(lost: readonly string[]): string {
  const what = lost.length === 0 ? 'this change' : lost.join(', ');
  return `Discard ${what}? They are removed from this device and are not sent to your account. This cannot be undone unless you exported a backup first.`;
}
