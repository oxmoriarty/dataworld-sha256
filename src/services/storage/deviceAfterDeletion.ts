/**
 * What happens to this device after "Delete all my data" ran against the cloud (R-19.6, R-16.5).
 * The device holds copies of the deleted data and may hold queued changes for it. Left alone, the
 * next sync would send those changes again and the data would be back, so:
 *
 * 1. The queue is cleared first, always. It is what a later sync would send, and the user confirmed
 *    that changes waiting to sync go too. The records themselves stay until step 2.
 * 2. The device database is purged when the deletion finished (nothing left to report) or removed
 *    something, even if the cloud held nothing (a device-only draft is still the user's data to
 *    delete). If the purge does not succeed, the copies stay, but nothing is queued for them.
 */
export interface DeviceCleanupDeps {
  readonly clearQueue: () => Promise<void>;
  readonly purge: () => Promise<{ readonly ok: boolean }>;
}

export interface DeviceCleanupResult {
  readonly queueCleared: boolean;
  readonly purged: boolean;
  /** Whether a purge was tried. */
  readonly attempted: boolean;
  /** One sentence for the result list. */
  readonly line: string;
}

export const DEVICE_PURGED_LINE = 'The copies saved on this device were removed too.';
export const DEVICE_KEPT_LINE =
  'The copies saved on this device were not removed. Changes waiting to sync were cleared, so they will not be sent again. Use Clear local data in Account to remove the copies.';
export const DEVICE_KEPT_UNFINISHED_LINE =
  'The copies saved on this device were kept because deleting from your account did not finish. Changes waiting to sync were cleared, so they will not be sent again.';
export const DEVICE_QUEUE_STUCK_LINE =
  'Changes waiting to sync could not be cleared on this device. Use Clear local data in Account before you sync again.';

export async function settleDeviceAfterDeletion(
  input: { readonly complete: boolean; readonly changedNow: boolean },
  deps: DeviceCleanupDeps,
): Promise<DeviceCleanupResult> {
  let queueCleared: boolean;
  try {
    await deps.clearQueue();
    queueCleared = true;
  } catch {
    queueCleared = false;
  }
  const attempted = input.complete || input.changedNow;
  let purged = false;
  if (attempted) {
    try {
      purged = (await deps.purge()).ok;
    } catch {
      purged = false;
    }
  }
  const line = purged
    ? DEVICE_PURGED_LINE
    : !queueCleared
      ? DEVICE_QUEUE_STUCK_LINE
      : attempted
        ? DEVICE_KEPT_LINE
        : DEVICE_KEPT_UNFINISHED_LINE;
  return { queueCleared, purged, attempted, line };
}
