/**
 * Read seam over the outbox store (design 5.2). It only counts. The runner, the operation
 * registry and any way to enqueue arrive with P17.5; until then the store is schema only.
 */
import type { IDBPDatabase } from 'idb';
import { STORE } from './schema';

/** Number of operations waiting in this user's outbox. */
export function countOutbox(db: IDBPDatabase): Promise<number> {
  return db.count(STORE.outbox);
}
