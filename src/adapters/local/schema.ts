/**
 * IndexedDB layout of one user's database (design 5.1). `SCHEMA_VERSION` is the IndexedDB version
 * number. A database with a higher version was written by a newer app and is never opened or
 * downgraded (see `openUserDatabase`).
 *
 * Every cached record stores the server `revision` it was last confirmed at (inside the model
 * value) and a `dirty` flag. A local draft carries `location: 'draft'` and lives in the same store.
 * The `outbox` store is schema only here: the runner and the operation handlers arrive later.
 */

export const SCHEMA_VERSION = 1;

/** The database of one user. User ids are UUIDs, never emails or names (design 3.5.1). */
export function userDatabaseName(userId: string): string {
  return `dataworld:${userId}`;
}

export const STORE = {
  worlds: 'worlds',
  entities: 'entities',
  relationships: 'relationships',
  layouts: 'layouts',
  scenarios: 'scenarios',
  scenarioResults: 'scenarioResults',
  reports: 'reports',
  events: 'events',
  transactions: 'transactions',
  verifications: 'verifications',
  outbox: 'outbox',
  importDraft: 'importDraft',
  meta: 'meta',
} as const;

export type StoreName = (typeof STORE)[keyof typeof STORE];

/** Where a cached record came from. `draft` means it exists only on this device so far. */
export type RecordLocation = 'cache' | 'draft';

/** Bookkeeping stored next to every cached model record and stripped on read. */
export interface LocalMeta {
  readonly dirty: boolean;
  readonly location: RecordLocation;
}

/**
 * Creates every store on a new database. Runs inside the versionchange transaction, so it uses
 * the raw API. Later versions add steps keyed on `oldVersion`; nothing is ever dropped here.
 */
export function upgradeSchema(db: IDBDatabase, oldVersion: number): void {
  if (oldVersion < 1) {
    const worlds = db.createObjectStore(STORE.worlds, { keyPath: 'id' });
    worlds.createIndex('bySeq', 'seq');

    const entities = db.createObjectStore(STORE.entities, { keyPath: ['worldId', 'key'] });
    entities.createIndex('byWorld', 'worldId');
    const relationships = db.createObjectStore(STORE.relationships, {
      keyPath: ['worldId', 'key'],
    });
    relationships.createIndex('byWorld', 'worldId');

    db.createObjectStore(STORE.layouts, { keyPath: 'worldId' });

    const scenarios = db.createObjectStore(STORE.scenarios, { keyPath: 'id' });
    scenarios.createIndex('byWorld', 'worldId');
    scenarios.createIndex('bySeq', 'seq');

    db.createObjectStore(STORE.scenarioResults, { keyPath: 'id' }).createIndex(
      'byWorld',
      'worldId',
    );
    db.createObjectStore(STORE.reports, { keyPath: 'id' }).createIndex('byWorld', 'worldId');

    const events = db.createObjectStore(STORE.events, { keyPath: 'id' });
    events.createIndex('byWorld', 'worldId');
    events.createIndex('bySeq', 'seq');
    events.createIndex('byEventHash', 'eventHash');

    const transactions = db.createObjectStore(STORE.transactions, { keyPath: 'id' });
    transactions.createIndex('byEvent', 'eventId');
    transactions.createIndex('byTxHash', 'txHash');
    db.createObjectStore(STORE.verifications, { keyPath: 'id' }).createIndex('byEvent', 'eventId');

    // Design 5.2: { id, seq, userId, worldId, kind, payload, state, ... }. `seq` orders the queue.
    const outbox = db.createObjectStore(STORE.outbox, { keyPath: 'seq', autoIncrement: true });
    outbox.createIndex('byId', 'id', { unique: true });
    outbox.createIndex('byState', 'state');
    outbox.createIndex('byWorld', 'worldId');

    db.createObjectStore(STORE.importDraft, { keyPath: 'id' });

    const meta = db.createObjectStore(STORE.meta, { keyPath: 'key' });
    meta.put({ key: 'schemaVersion', value: SCHEMA_VERSION });
  }
}
