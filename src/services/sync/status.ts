/**
 * What the device knows about each world and about the queue, in the terms the UI shows. Pure:
 * it reads the cached world states and the outbox and decides.
 */
import type { OutboxOperation } from './operations';
import type { CachedWorldState } from './ports';

export type DeviceWorldLocation = 'device-queued' | 'cloud-pending' | 'cloud-synced';

/**
 * - `device-queued`: the world exists only on this device so far (its upload is queued).
 * - `cloud-pending`: the account holds it, and this device has operations for it that are not
 *   confirmed yet (a rename, a scenario, a layout, a record).
 * - `cloud-synced`: the account holds it and nothing is waiting.
 */
export function locationOfDeviceWorld(
  state: Pick<CachedWorldState, 'id' | 'location'>,
  ops: readonly OutboxOperation[],
): DeviceWorldLocation {
  if (state.location === 'draft') return 'device-queued';
  return ops.some((op) => op.worldId === state.id) ? 'cloud-pending' : 'cloud-synced';
}

export interface QueueCounts {
  /** Operations that will be sent: `queued` and `in_progress`. */
  readonly pending: number;
  /** Operations that need the user: `failed`, `blocked` and `quarantined`. */
  readonly attention: number;
}

export function countQueue(ops: readonly OutboxOperation[]): QueueCounts {
  let pending = 0;
  let attention = 0;
  for (const op of ops) {
    if (op.state === 'queued' || op.state === 'in_progress') pending += 1;
    else attention += 1;
  }
  return { pending, attention };
}
