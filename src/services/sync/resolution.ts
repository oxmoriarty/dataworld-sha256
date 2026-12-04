/**
 * What the user can do about an operation that needs attention (design 5.5, R-17.5 AC2 and AC3).
 *
 * - `retry`: a `failed` operation, or one blocked by capacity, goes back to `queued` with a fresh
 *   attempt count. The operations that wait for it follow.
 * - `discard` (after confirmation): the operation and every operation that depends on it are
 *   removed, and the local records they created or changed are removed or handed back to the
 *   cloud's version (the next pull replaces them). Nothing is dropped without `planDiscard` having
 *   said what is lost.
 * - Export: the backup export of the world stays available; it is not part of this module.
 * - Conflicts (`revision_conflict`) are settled by `conflicts.ts`, and a world deleted in the
 *   cloud by `deletedInCloud.ts`.
 *
 * Nothing here touches the cloud.
 */
import type { OperationKind, OutboxOperation } from './operations';
import type { DiscardItem, LocalSyncStore } from './ports';
import { dependsOn, malformed } from './registry';

/** The states that need the user. `queued` and `in_progress` operations are the runner's. */
const NEEDS_ATTENTION = new Set(['failed', 'blocked', 'quarantined']);

export interface OperationIssue {
  readonly seq: number;
  readonly kind: OperationKind;
  readonly worldId: string | null;
  readonly state: 'failed' | 'blocked' | 'quarantined';
  /** Why it is blocked: `capacity`, `deleted_in_cloud` or `revision_conflict`. */
  readonly blockReason: string | null;
  /** A fixed reason code (`permission_denied`, `request_too_large`, ...), or null. */
  readonly reason: string | null;
  readonly attempts: number;
  /** Operations that wait for this one. */
  readonly waiting: number;
}

/** Whether the user can retry this operation as it stands. */
export function canRetry(op: Pick<OutboxOperation, 'state' | 'blockReason'>): boolean {
  return op.state === 'failed' || (op.state === 'blocked' && op.blockReason === 'capacity');
}

/** The operations that wait, directly or through others, for `seq`. */
export function dependantsOf(
  seq: number,
  ops: readonly OutboxOperation[],
): readonly OutboxOperation[] {
  const root = ops.find((o) => o.seq === seq);
  if (!root || malformed(root) !== null) return [];
  const members = [root];
  const out: OutboxOperation[] = [];
  for (const op of ops) {
    if (op.seq <= seq || op.state === 'quarantined' || malformed(op) !== null) continue;
    if (members.some((m) => m.seq < op.seq && dependsOn(op, m))) {
      members.push(op);
      out.push(op);
    }
  }
  return out;
}

/** Every operation that needs the user, with how many wait behind it. */
export async function listIssues(local: LocalSyncStore): Promise<readonly OperationIssue[]> {
  const ops = await local.outbox.list();
  const issues: OperationIssue[] = [];
  for (const op of ops) {
    if (!NEEDS_ATTENTION.has(op.state)) continue;
    issues.push({
      seq: op.seq,
      kind: op.kind,
      worldId: op.worldId,
      state: op.state as OperationIssue['state'],
      blockReason: op.blockReason ?? null,
      reason: op.lastError,
      attempts: op.attempts,
      waiting: dependantsOf(op.seq, ops).length,
    });
  }
  return issues;
}

/** Puts one operation back in the queue. Returns false when it cannot be retried. */
export async function retryOperation(local: LocalSyncStore, seq: number): Promise<boolean> {
  const op = (await local.outbox.list()).find((o) => o.seq === seq);
  if (!op || !canRetry(op)) return false;
  await local.outbox.update(seq, {
    state: 'queued',
    blockReason: null,
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
  });
  return true;
}

/** Retries every operation that can be retried. Returns how many were queued again. */
export async function retryAll(local: LocalSyncStore): Promise<number> {
  let count = 0;
  for (const op of await local.outbox.list()) {
    if (canRetry(op) && (await retryOperation(local, op.seq))) count += 1;
  }
  return count;
}

export interface DiscardPlan {
  /** The operation the user chose, then the operations that depend on it. */
  readonly operations: readonly OutboxOperation[];
  /** What is lost, in plain words, one line per kind of change with its count. */
  readonly lost: readonly string[];
}

const LABELS: Record<string, readonly [string, string]> = {
  world: ['new world saved only on this device', 'new worlds saved only on this device'],
  rename: ['change to a world name or description', 'changes to world names or descriptions'],
  worldDelete: ['world deletion', 'world deletions'],
  layout: ['layout change', 'layout changes'],
  scenarioNew: ['new scenario', 'new scenarios'],
  scenarioEdit: ['change to a scenario', 'changes to scenarios'],
  scenarioDelete: ['scenario deletion', 'scenario deletions'],
  result: ['saved scenario result', 'saved scenario results'],
  report: ['saved report', 'saved reports'],
  reportDelete: ['saved report deletion', 'saved report deletions'],
  event: ['provenance record', 'provenance records'],
  eventDelete: ['provenance record deletion', 'provenance record deletions'],
  tx: ['transaction record', 'transaction records'],
  receipt: ['transaction receipt update', 'transaction receipt updates'],
  check: ['verification check', 'verification checks'],
  file: ['stored-file step', 'stored-file steps'],
};

function categoryOf(op: OutboxOperation): string {
  switch (op.kind) {
    case 'world.create':
    case 'world.upload_entities':
    case 'world.upload_relationships':
    case 'world.complete':
      return 'world';
    case 'world.update_meta':
      return 'rename';
    case 'world.delete':
      return 'worldDelete';
    case 'layout.apply':
    case 'layout.reset':
    case 'layout.restore_previous':
      return 'layout';
    case 'scenario.upsert':
      return (op.payload as { mode?: unknown }).mode === 'create' ? 'scenarioNew' : 'scenarioEdit';
    case 'scenario.delete':
      return 'scenarioDelete';
    case 'result.insert':
      return 'result';
    case 'report.insert':
      return 'report';
    case 'report.delete':
      return 'reportDelete';
    case 'event.insert':
      return 'event';
    case 'event.delete':
      return 'eventDelete';
    case 'tx.insert':
      return 'tx';
    case 'tx.update_receipt':
      return 'receipt';
    case 'verification.insert':
      return 'check';
    default:
      return 'file';
  }
}

/** Plain wording of what a set of operations stands for. The upload steps of one world count once. */
export function describeLoss(ops: readonly OutboxOperation[]): readonly string[] {
  const counts = new Map<string, number>();
  const worlds = new Set<string>();
  for (const op of ops) {
    const category = categoryOf(op);
    if (category === 'world') {
      const id = op.worldId ?? '';
      if (worlds.has(id)) continue;
      worlds.add(id);
    }
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  return [...counts].map(([category, n]) => {
    const label = LABELS[category] ?? ['a change', 'changes'];
    return n === 1 ? `1 ${label[0]}` : `${String(n)} ${label[1]}`;
  });
}

/** What discarding `seq` would remove. Null when the operation does not exist. */
export async function planDiscard(local: LocalSyncStore, seq: number): Promise<DiscardPlan | null> {
  const ops = await local.outbox.list();
  const root = ops.find((o) => o.seq === seq);
  if (!root) return null;
  const operations = [root, ...dependantsOf(seq, ops)];
  return { operations, lost: describeLoss(operations) };
}

/** The local change an operation stands for, as `discardLocal` takes it. Cloud-side steps have none. */
export function discardItemOf(op: OutboxOperation): DiscardItem | null {
  if (malformed(op) !== null) return null;
  const world = op.worldId;
  switch (op.kind) {
    case 'world.create':
    case 'world.upload_entities':
    case 'world.upload_relationships':
    case 'world.complete':
      return world === null ? null : { subject: `world:${world}`, remove: true };
    case 'world.update_meta':
      return world === null ? null : { subject: `world:${world}`, remove: false };
    case 'layout.apply':
    case 'layout.reset':
    case 'layout.restore_previous':
      return world === null ? null : { subject: `layout:${world}`, remove: false };
    case 'scenario.upsert': {
      const p = op.payload as { mode: string; id?: string; scenario?: { id: string } };
      const id = p.mode === 'create' ? p.scenario?.id : p.id;
      return id === undefined ? null : { subject: `scenario:${id}`, remove: p.mode === 'create' };
    }
    case 'result.insert':
      return {
        subject: `result:${(op.payload as { record: { id: string } }).record.id}`,
        remove: true,
      };
    case 'report.insert':
      return {
        subject: `report:${(op.payload as { record: { id: string } }).record.id}`,
        remove: true,
      };
    case 'event.insert':
      return {
        subject: `event:${(op.payload as { event: { id: string } }).event.id}`,
        remove: true,
      };
    case 'tx.insert':
      return {
        subject: `tx:${(op.payload as { transaction: { id: string } }).transaction.id}`,
        remove: true,
      };
    case 'tx.update_receipt':
      return {
        subject: `tx:${(op.payload as { transactionId: string }).transactionId}`,
        remove: false,
      };
    case 'verification.insert':
      return {
        subject: `verification:${(op.payload as { check: { id: string } }).check.id}`,
        remove: true,
      };
    default:
      return null;
  }
}

/**
 * Discards the operation and the operations that wait for it, and hands the local records they
 * touched back to the cloud. Returns the plan that was carried out, or null when the operation is
 * gone. Call only after the user confirmed `planDiscard`.
 */
export async function discardOperation(
  local: LocalSyncStore,
  seq: number,
): Promise<DiscardPlan | null> {
  const plan = await planDiscard(local, seq);
  if (!plan) return null;
  const items = new Map<string, DiscardItem>();
  for (const op of plan.operations) {
    const item = discardItemOf(op);
    if (!item) continue;
    // A record that was created here is removed even if a later change only edited it.
    const have = items.get(item.subject);
    items.set(item.subject, have?.remove === true ? have : item);
  }
  // Operations first, so a crash in between leaves records the pull will tidy, not operations
  // that point at nothing.
  for (const op of plan.operations) await local.outbox.remove(op.seq);
  await local.discardLocal([...items.values()]);
  return plan;
}
