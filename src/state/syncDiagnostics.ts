import type { OperationKind, OperationState, OutboxOperation } from '../services/sync/operations';

/**
 * What the diagnostics panel may know about a queued operation (R-17.3 AC3). It carries the kind,
 * the world, the state, the attempt count, a reason chosen from a fixed list and the next attempt
 * time. It never carries the payload, the stored error text, a salt or a token: the stored
 * `lastError` is read only to tell "tried before" from "never tried" and is dropped here.
 */
export type SyncReason =
  | 'waiting'
  | 'sending'
  | 'retrying'
  | 'capacity'
  | 'sign_in'
  | 'deleted_in_cloud'
  | 'held'
  | 'rejected'
  | 'damaged';

export interface OperationView {
  readonly seq: number;
  readonly kind: OperationKind | 'unknown';
  readonly worldId: string | null;
  /**
   * The id of the scenario, result, report, provenance record or transaction the operation is
   * about, so a list can mark that item "pending sync". An id is a random UUID, not a secret.
   */
  readonly targetId: string | null;
  readonly state: OperationState;
  readonly attempts: number;
  readonly reason: SyncReason;
  /** When the next attempt may start, or null when it is not scheduled (waiting for the user or for a connection). */
  readonly nextAttemptAt: number | null;
}

/** The fixed reason texts. None of them repeats anything the cloud or the browser said. */
export const SYNC_REASON_TEXT: Record<SyncReason, string> = {
  waiting: 'Waiting to be sent.',
  sending: 'Being sent now.',
  retrying: 'The last attempt did not finish. It will be tried again.',
  capacity: 'The cloud storage for this app is full. The change stays on this device.',
  sign_in: 'Sign in again to continue. The change stays on this device.',
  deleted_in_cloud: 'The world was deleted in your account. The change is on hold.',
  held: 'On hold until you choose what to do.',
  rejected: 'The account did not accept this change. Retry it, export a backup, or discard it.',
  damaged: 'This stored change is damaged and was set aside. Other changes are not affected.',
};

const KIND_TEXT: Record<OperationKind, string> = {
  'world.create': 'Create world',
  'world.upload_entities': 'Upload entities',
  'world.upload_relationships': 'Upload relationships',
  'world.complete': 'Finish world upload',
  'world.update_meta': 'Change world details',
  'world.delete': 'Delete world',
  'layout.apply': 'Save layout',
  'layout.reset': 'Reset layout',
  'layout.restore_previous': 'Restore previous layout',
  'scenario.upsert': 'Save scenario',
  'scenario.delete': 'Delete scenario',
  'result.insert': 'Save scenario result',
  'report.insert': 'Save report',
  'report.delete': 'Delete report',
  'event.insert': 'Save provenance record',
  'event.delete': 'Delete provenance record',
  'tx.insert': 'Save transaction',
  'tx.update_receipt': 'Update transaction receipt',
  'verification.insert': 'Save verification check',
  'file.reserve': 'Reserve stored file',
  'file.mark_uploaded': 'Confirm stored file',
  'file.delete': 'Delete stored file',
  'backup.reserve': 'Reserve cloud backup',
  'backup.mark_uploaded': 'Confirm cloud backup',
  'backup.delete': 'Delete cloud backup',
};

export function operationKindText(kind: OperationView['kind']): string {
  return kind === 'unknown' ? 'Unrecognised change' : KIND_TEXT[kind];
}

function reasonOf(op: OutboxOperation): SyncReason {
  switch (op.state) {
    case 'queued':
      // The runner keeps an operation whose call the cloud refused for the session queued, with
      // the error `auth`, and pauses the outbox (design 5.5).
      if (op.lastError === 'auth') return 'sign_in';
      return op.attempts > 0 || op.lastError !== null ? 'retrying' : 'waiting';
    case 'in_progress':
      return 'sending';
    case 'blocked':
      if (op.blockReason === 'capacity') return 'capacity';
      if (op.blockReason === 'auth') return 'sign_in';
      if (op.blockReason === 'deleted_in_cloud') return 'deleted_in_cloud';
      return 'held';
    case 'failed':
      return 'rejected';
    case 'quarantined':
      return 'damaged';
  }
}

function idOf(value: unknown): string | null {
  return typeof value === 'object' &&
    value !== null &&
    typeof (value as { id?: unknown }).id === 'string'
    ? (value as { id: string }).id
    : null;
}

/** The item an operation is about. Reads only id fields of the payload and returns nothing else from it. */
export function targetIdOf(op: Pick<OutboxOperation, 'kind' | 'payload'>): string | null {
  const p = (typeof op.payload === 'object' && op.payload !== null ? op.payload : {}) as Record<
    string,
    unknown
  >;
  switch (op.kind) {
    case 'scenario.upsert':
      return p.mode === 'update' && typeof p.id === 'string' ? p.id : idOf(p.scenario);
    case 'scenario.delete':
    case 'report.delete':
    case 'event.delete':
      return typeof p.id === 'string' ? p.id : null;
    case 'result.insert':
    case 'report.insert':
      return idOf(p.record);
    case 'event.insert':
      return idOf(p.event);
    case 'tx.insert':
      return idOf(p.transaction);
    case 'tx.update_receipt':
      return typeof p.transactionId === 'string' ? p.transactionId : null;
    case 'verification.insert':
      return idOf(p.check);
    default:
      return null;
  }
}

const KNOWN_KINDS = new Set<string>(Object.keys(KIND_TEXT));

export function viewOperations(ops: readonly OutboxOperation[], now: number): OperationView[] {
  return ops.map((op) => ({
    seq: op.seq,
    kind: KNOWN_KINDS.has(op.kind) ? op.kind : 'unknown',
    worldId: op.worldId,
    targetId: targetIdOf(op),
    state: op.state,
    attempts: op.attempts,
    reason: reasonOf(op),
    nextAttemptAt: op.state === 'queued' && op.nextAttemptAt > now ? op.nextAttemptAt : null,
  }));
}
