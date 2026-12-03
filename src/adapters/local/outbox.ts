/**
 * The outbox store (design 5.2): operations waiting to reach the cloud, in the owner's database.
 *
 * - `enqueue*` run inside the transaction of the local write that causes them, so a record and its
 *   operations are stored together or not at all. A crash can never leave a saved record whose
 *   operation was lost.
 * - Every operation carries the owner's user id (R-17.1 AC4). The runner compares it with the
 *   session user before it runs anything.
 * - `createOutboxStore` is the runner's view: list in `seq` order, update, remove.
 */
import type { IDBPDatabase, IDBPTransaction } from 'idb';
import {
  isOperationKind,
  type NewOperation,
  type OutboxOperation,
} from '../../services/sync/operations';
import type { OutboxStore, OutboxUpdate } from '../../services/sync/ports';
import { STORE } from './schema';

type Tx = IDBPTransaction<unknown, string[], 'readwrite'>;

/** Number of operations waiting in this user's outbox. */
export function countOutbox(db: IDBPDatabase): Promise<number> {
  return db.count(STORE.outbox);
}

export interface OutboxContext {
  readonly userId: string;
  readonly now: () => number;
  readonly newId: () => string;
}

/** Appends operations in the given order. Call inside the transaction of the local write. */
export async function enqueueIn(
  tx: Tx,
  ctx: OutboxContext,
  operations: readonly NewOperation[],
): Promise<void> {
  const store = tx.objectStore(STORE.outbox);
  for (const op of operations) {
    await store.add({
      id: ctx.newId(),
      userId: ctx.userId,
      worldId: op.worldId,
      kind: op.kind,
      payload: op.payload,
      ...(op.baseRevision === undefined ? {} : { baseRevision: op.baseRevision }),
      state: 'queued',
      attempts: 0,
      nextAttemptAt: 0,
      lastError: null,
      createdAt: ctx.now(),
    });
  }
}

/** Every operation of the outbox in `seq` order, as stored. */
export async function readOutboxIn(tx: Tx): Promise<OutboxOperation[]> {
  return normalizeAll((await tx.objectStore(STORE.outbox).getAll()) as unknown[]);
}

function normalizeAll(records: readonly unknown[]): OutboxOperation[] {
  const out: OutboxOperation[] = [];
  for (const record of records) {
    const op = normalize(record);
    if (op) out.push(op);
  }
  return out.sort((a, b) => a.seq - b.seq);
}

/** Reads a stored record. Fields that are missing or of the wrong type get inert values, so a damaged record can be quarantined instead of crashing the queue. */
function normalize(record: unknown): OutboxOperation | null {
  if (typeof record !== 'object' || record === null) return null;
  const r = record as Record<string, unknown>;
  if (typeof r.seq !== 'number') return null;
  const state = r.state;
  return {
    id: typeof r.id === 'string' ? r.id : '',
    seq: r.seq,
    userId: typeof r.userId === 'string' ? r.userId : '',
    worldId: typeof r.worldId === 'string' ? r.worldId : null,
    kind: (isOperationKind(r.kind) ? r.kind : String(r.kind)) as OutboxOperation['kind'],
    payload: r.payload,
    ...(typeof r.baseRevision === 'number' ? { baseRevision: r.baseRevision } : {}),
    state:
      state === 'queued' ||
      state === 'in_progress' ||
      state === 'blocked' ||
      state === 'failed' ||
      state === 'quarantined'
        ? state
        : 'quarantined',
    ...(typeof r.blockReason === 'string' ? { blockReason: r.blockReason } : {}),
    attempts: typeof r.attempts === 'number' ? r.attempts : 0,
    nextAttemptAt: typeof r.nextAttemptAt === 'number' ? r.nextAttemptAt : 0,
    lastError: typeof r.lastError === 'string' ? r.lastError : null,
    createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0,
  };
}

/** The runner's view of the outbox of one open database. */
export function createOutboxStore(db: IDBPDatabase): OutboxStore {
  return {
    async list() {
      return normalizeAll((await db.getAll(STORE.outbox)) as unknown[]);
    },
    async update(seq: number, patch: OutboxUpdate) {
      const tx = db.transaction(STORE.outbox, 'readwrite');
      const current = (await tx.store.get(seq)) as Record<string, unknown> | undefined;
      if (current) {
        const next: Record<string, unknown> = { ...current, ...patch };
        // An absent block reason is removed, not stored as undefined.
        if (patch.blockReason === null) delete next.blockReason;
        await tx.store.put(next);
      }
      await tx.done;
    },
    async remove(seq: number) {
      await db.delete(STORE.outbox, seq);
    },
  };
}
