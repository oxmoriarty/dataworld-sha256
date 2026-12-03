import type { OperationView } from '../../state/syncDiagnostics';
import type { WorldLocation } from '../../state';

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

export const changes = (n: number): string => `${String(n)} change${n === 1 ? '' : 's'}`;

export interface WorldSyncInput {
  readonly location: WorldLocation;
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
  if (pending > 0 || input.location === 'device-queued' || input.location === 'cloud-pending') {
    return {
      kind: 'pending',
      text: pending > 0 ? `${changes(pending)} waiting to sync` : 'Waiting to sync',
      reason: null,
    };
  }
  return { kind: 'synced', text: 'Synced', reason: null };
}
