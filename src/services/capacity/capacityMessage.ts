/**
 * What the user is told when the shared Supabase project reaches a platform limit (R-14.7 AC3,
 * AC5; design 5.10). The limit belongs to the project, not to the person: the wording never blames
 * the user, never names an allowance for them, and never uses the words "quota" or "allowance"
 * (R-14.5 AC3). No server text is shown.
 *
 * Two situations (`CapacityKind` from the classifier):
 * - `space`: the platform is out of room (database disk or size, file storage). Deleting data can
 *   help, but only when the platform processes the deletion, and Storage may refuse deletions
 *   while the project is over its storage limit.
 * - `service`: a restriction that is not about space (bandwidth, an unpaid bill, an unnamed 402).
 *   Deleting data does not help; only the project administrator can act.
 *
 * `workKeptOnDevice` is true only when the failed work is queued on this device and will sync
 * later (the outbox, design 5.2, stages 3 and later). Stage 2 has no outbox, so the default
 * wording says what is true: the work was not saved to the cloud and is still open here.
 */

export type CapacityKind = 'space' | 'service';
export type CapacityAction = 'export_backup' | 'delete_data' | 'retry';

export interface CapacityMessageInput {
  readonly kind: CapacityKind;
  /** The failed work is queued on this device and syncs later. Default false (stage 2). */
  readonly workKeptOnDevice?: boolean;
  /** A deletion was also refused for the same reason (R-14.7 AC5). */
  readonly deletionRefused?: boolean;
}

export interface CapacityMessage {
  readonly text: string;
  readonly actions: readonly CapacityAction[];
}

export const CAPACITY_ACTION_LABELS: Record<CapacityAction, string> = {
  export_backup: 'Export backup',
  delete_data: 'Delete data I no longer need',
  retry: 'Retry',
};

/** R-14.7 AC3, word for word, for work that is kept on this device. */
export const CAPACITY_TEXT_KEPT_ON_DEVICE =
  'The cloud storage for this app is full. Your work is saved on this device and will sync when space is available.';

const SPACE_NOT_SAVED =
  'The cloud storage for this app is full. Your work was not saved to the cloud. It is still open in this window, and you can export a backup. Try again when space is available.';

const SERVICE_NOT_SAVED =
  'The cloud service for this app has reached a limit of its hosting plan, so it is not accepting changes. Your work was not saved to the cloud. It is still open in this window, and you can export a backup. Only the project administrator can lift this.';

const SERVICE_KEPT_ON_DEVICE =
  'The cloud service for this app has reached a limit of its hosting plan, so it is not accepting changes. Your work is saved on this device and will sync when the limit is lifted. Only the project administrator can lift this.';

const DELETION_REFUSED =
  ' Deleting data may not free space until the project administrator acts, because the platform can refuse deletions while it is over its limit.';

export function capacityMessage(input: CapacityMessageInput): CapacityMessage {
  const kept = input.workKeptOnDevice === true;
  let text: string;
  if (input.kind === 'space') {
    text = kept ? CAPACITY_TEXT_KEPT_ON_DEVICE : SPACE_NOT_SAVED;
    if (input.deletionRefused === true) text += DELETION_REFUSED;
  } else {
    text = kept ? SERVICE_KEPT_ON_DEVICE : SERVICE_NOT_SAVED;
  }
  return {
    text,
    actions:
      input.kind === 'space'
        ? ['export_backup', 'delete_data', 'retry']
        : ['export_backup', 'retry'],
  };
}
