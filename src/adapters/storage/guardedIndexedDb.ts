/**
 * The only module that may touch the raw IndexedDB factory (R-16.2 AC1, R-19.1 AC6).
 * `npm run check:boundaries` rejects `indexedDB` anywhere else under `src/`, and the `idb` package
 * anywhere outside `src/adapters/local/` (which wraps the handle this module opens). Every open and every listing first
 * checks the session store, so no database is created, opened or enumerated before a session
 * exists. The protected stores and the local repositories obtain IndexedDB through here.
 *
 * Deleting a database by name is guarded the same way: it needs a session (the purge runs before
 * the sign-out) and never opens or reads the database. What to seal or purge is decided by
 * `src/adapters/local/localDataOwner.ts`, not here.
 */
import { sessionUserId, type SessionState } from '../../state/session';
import type { ReadableStore } from '../../state/store';

export class IndexedDbAccessError extends Error {
  constructor() {
    super('IndexedDB is available only while a user is signed in.');
    this.name = 'IndexedDbAccessError';
  }
}

/** Another connection to the database is still open and did not close when asked. */
export class IndexedDbBlockedError extends Error {
  constructor() {
    super('IndexedDB is busy: another tab still has this database open.');
    this.name = 'IndexedDbBlockedError';
  }
}

export interface GuardedIndexedDb {
  /** Opens (and creates on first use) a database. Rejects without a session. */
  open: (
    name: string,
    version?: number,
    onUpgrade?: (db: IDBDatabase, event: IDBVersionChangeEvent) => void,
  ) => Promise<IDBDatabase>;
  /** Lists databases. Rejects without a session. */
  databases: () => Promise<IDBDatabaseInfo[]>;
  /** Deletes a database by name without opening it. Rejects without a session. */
  deleteDatabase: (name: string) => Promise<void>;
}

/**
 * `factory` defaults to the browser's IndexedDB and is read lazily, so creating the guard never
 * touches storage. Tests pass a stub.
 */
export function createGuardedIndexedDb(
  session: ReadableStore<SessionState>,
  factory?: () => IDBFactory,
): GuardedIndexedDb {
  const idb = (): IDBFactory => (factory ? factory() : globalThis.indexedDB);
  const assertSession = (): void => {
    if (sessionUserId(session.getState()) === null) throw new IndexedDbAccessError();
  };
  return {
    open(name, version, onUpgrade) {
      return new Promise<IDBDatabase>((resolve, reject) => {
        try {
          assertSession();
          const request = idb().open(name, version);
          let blocked = false;
          // A version change that another tab does not allow would leave this promise pending
          // forever. Reject instead, and close the handle if the open completes later.
          request.onblocked = () => {
            blocked = true;
            reject(new IndexedDbBlockedError());
          };
          request.onupgradeneeded = (event) => {
            onUpgrade?.(request.result, event);
          };
          request.onsuccess = () => {
            if (blocked) request.result.close();
            else resolve(request.result);
          };
          request.onerror = () => {
            reject(request.error ?? new Error('IndexedDB open failed'));
          };
        } catch (error) {
          reject(error instanceof Error ? error : new Error('IndexedDB open failed'));
        }
      });
    },
    databases() {
      try {
        assertSession();
        return idb().databases();
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('IndexedDB failed'));
      }
    },
    deleteDatabase(name) {
      return new Promise<void>((resolve, reject) => {
        try {
          assertSession();
          const request = idb().deleteDatabase(name);
          request.onblocked = () => {
            reject(new IndexedDbBlockedError());
          };
          request.onsuccess = () => {
            resolve();
          };
          request.onerror = () => {
            reject(request.error ?? new Error('IndexedDB delete failed'));
          };
        } catch (error) {
          reject(error instanceof Error ? error : new Error('IndexedDB delete failed'));
        }
      });
    },
  };
}
