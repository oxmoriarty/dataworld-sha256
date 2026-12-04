import type { OperationView } from '../../state/syncDiagnostics';
import type { SyncHold, WorldLocation } from '../../state';

export type SyncStateKind =
  | 'synced'
  | 'not_synced_yet'
  | 'syncing'
  | 'pending'
  | 'offline'
  | 'cloud_unavailable'
  | 'attention'
  | 'local_draft';

/** The short reason shown after "needs attention", from the fixed reason of the first operation that needs the user. */
export function attentionReason(ops: readonly OperationView[]): string | null {
  const needs = ops.filter((op) => op.state !== 'queued' && op.state !== 'in_progress');
  if (needs.some((op) => op.reason === 'capacity')) return 'cloud storage full';
  if (needs.some((op) => op.reason === 'sign_in')) return 'sign in again';
  return null;
}

/** The time of the next attempt as the user's clock shows it. */
export const clockTime = (at: number): string => new Date(at).toLocaleTimeString();

/**
 * Why the queue waits although the cloud answers. The controller's own hold wins. The queue says
 * the same for a tab that did not run the sync itself: an operation the cloud refused for the
 * session is still queued with the reason `sign_in`, and one with a scheduled retry is `retrying`.
 */
export function effectiveHold(hold: SyncHold, ops: readonly OperationView[]): SyncHold {
  if (hold !== null) return hold;
  if (ops.some((op) => op.state === 'queued' && op.reason === 'sign_in')) return 'auth_required';
  if (ops.some((op) => op.state === 'queued' && op.nextAttemptAt !== null)) return 'retrying';
  return null;
}

/** The earliest time a waiting operation is tried again, or null when none is scheduled. */
export function nextAttemptOf(ops: readonly OperationView[]): number | null {
  let next: number | null = null;
  for (const op of ops) {
    if (op.nextAttemptAt !== null && (next === null || op.nextAttemptAt < next)) {
      next = op.nextAttemptAt;
    }
  }
  return next;
}

/** The sentence the details show for a hold, or null. */
export function holdSentence(hold: SyncHold, nextAttemptAt: number | null): string | null {
  if (hold === 'auth_required') {
    return 'Sync is paused because your session was not accepted. Sign in again to continue. Your changes stay on this device.';
  }
  if (hold === 'retrying') {
    return nextAttemptAt === null
      ? 'The last attempt did not finish. Sync will try again shortly.'
      : `The last attempt did not finish. Next attempt at ${clockTime(nextAttemptAt)}.`;
  }
  return null;
}

export const changes = (n: number): string => `${String(n)} change${n === 1 ? '' : 's'}`;

export interface WorldSyncInput {
  readonly location: WorldLocation;
  /** Why the queue waits, if it does. */
  readonly hold?: SyncHold;
  readonly status: 'idle' | 'syncing' | 'offline' | 'cloud_unavailable';
  readonly operations: readonly OperationView[];
  readonly worldId: string;
}

/** The sync state of one world, or null for a world that is never synced (the sample, a session-only world). */
export function worldSyncState(
  input: WorldSyncInput,
): { kind: SyncStateKind; text: string; reason: string | null } | null {
  if (input.location === 'sample' || input.location === 'session') return null;
  if (input.location === 'local-draft') {
    return { kind: 'local_draft', text: 'Local draft, not yet synced', reason: null };
  }
  const mine = input.operations.filter((op) => op.worldId === input.worldId);
  const attention = mine.filter((op) => op.state !== 'queued' && op.state !== 'in_progress');
  const pending = mine.length - attention.length;
  if (attention.length > 0) {
    const reason = attentionReason(attention);
    return {
      kind: 'attention',
      text: `Needs attention${reason ? `: ${reason}` : ''} (${String(attention.length)})`,
      reason,
    };
  }
  if (input.hold === 'auth_required' && pending > 0 && input.status === 'idle') {
    return {
      kind: 'attention',
      text: `Paused, sign in again, ${changes(pending)} saved on this device`,
      reason: 'sign in again',
    };
  }
  if (input.status === 'offline') {
    return {
      kind: 'offline',
      text: pending > 0 ? `Offline, ${changes(pending)} saved on this device` : 'Offline',
      reason: null,
    };
  }
  if (input.status === 'cloud_unavailable') {
    return {
      kind: 'cloud_unavailable',
      text:
        pending > 0
          ? `Cloud unavailable, ${changes(pending)} saved on this device`
          : 'Cloud unavailable',
      reason: null,
    };
  }
  if (input.status === 'syncing' && (pending > 0 || input.location === 'device-queued')) {
    return { kind: 'syncing', text: 'Syncing', reason: null };
  }
  if (input.hold === 'retrying' && pending > 0) {
    return { kind: 'pending', text: `${changes(pending)} waiting to sync, retrying`, reason: null };
  }
  if (pending > 0 || input.location === 'device-queued' || input.location === 'cloud-pending') {
    return {
      kind: 'pending',
      text: pending > 0 ? `${changes(pending)} waiting to sync` : 'Waiting to sync',
      reason: null,
    };
  }
  return { kind: 'synced', text: 'Synced', reason: null };
}
